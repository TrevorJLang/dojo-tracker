const MODEL_MODULE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";

const $ = (id) => document.getElementById(id);
const video = $("camera"), canvas = $("overlay"), ctx = canvas.getContext("2d");
const STORAGE_KEY = "dojoTrackerSessionsV1";
const DIAG_KEY = "dojoTrackerDiagnosticV3";
const VERSION = "0.3.1";
const AUDIO_INTERVAL_KEY = "dojoTrackerAudioInterval";
let audioInterval = 1;
let report=null, lastReport=null, lastSampleAt=0, countdownUntil=0, countdownSpoken=0;
let positionReady=false, readySince=0, lostSince=0, lossAnnounced=false;
let sideLock=null, top=null, bottom=null, downAt=0, lastValidAt=0;
const MAX_SAMPLES=6000, SAMPLE_MS=150, GAP_MS=800;
let stream = null, landmarker = null, raf = 0, lastVideoTime = -1;
let session = null, activeSet = null, reps = 0, total = 0, sets = 0;
let phase = "waiting", lastRepAt = 0, lastPoseAt = 0;
let lastSpoken = 0, paused = false, angleSmooth = null, starting = false, bodyAnnounced = false, lastFrameAt=0;
const SET_IDLE_MS = 12000;
const clamp = (n,a,b)=>Math.max(a,Math.min(b,n));

function poseStatus(text, detected=false) {
  const el=$("poseStatus"); if(el.textContent!==text) el.textContent=text;
  el.classList.toggle("detected",detected);
}
function setStatus(text, pose="") { $("cameraStatus").textContent=text; if(pose) poseStatus(pose); }
function resetMovement(){phase="waiting";angleSmooth=null;top=null;bottom=null;downAt=0;sideLock=null;}
function resetReadiness(){resetMovement();positionReady=false;readySince=0;lostSince=0;lossAnnounced=false;lastValidAt=0;}
function diagnosticEvent(type,detail={}){
  if(report&&$("recordDiagnostics").checked&&report.events.length<2000)
    report.events.push({ms:Date.now()-report.startedAt,type,...detail});
}
function diagnosticSample(now,status,metrics={}){
  if(!report||!$("recordDiagnostics").checked||now-lastSampleAt<SAMPLE_MS)return;
  lastSampleAt=now;
  if(report.samples.length>=MAX_SAMPLES){report.truncated=true;return;}
  report.samples.push({ms:now-report.startedAt,status,phase,total,...metrics});
}
function countdownTick(now=Date.now()){
  if(!session||paused||!countdownUntil)return;
  const remaining=Math.ceil((countdownUntil-now)/1000);
  if(remaining<=0){countdownUntil=0;resetReadiness();$("activityState").textContent="Waiting for push-up position";speak("Get into push-up position");diagnosticEvent("countdown_finished");}
  else if(remaining!==countdownSpoken){countdownSpoken=remaining;$("activityState").textContent="Starting in "+remaining+" seconds";if(remaining<=3)speak(String(remaining));}
}
function trackingLoss(now,reason,metrics={}){
  readySince=0;diagnosticSample(now,reason,metrics);
  if(!lostSince)lostSince=now;
  if(now-lostSince>=GAP_MS){resetMovement();if(positionReady){positionReady=false;if(!lossAnnounced){speak("Tracking lost. Check your position");diagnosticEvent("tracking_lost",{reason});lossAnnounced=true;}}}
}
function drawPose(p,selected){
  if(!$("showOverlay").checked)return;
  const pairs=[[11,13],[13,15],[12,14],[14,16],[11,12],[11,23],[12,24],[23,24],[23,25],[25,27],[24,26],[26,28]];
  ctx.lineWidth=Math.max(2,canvas.width*.004);ctx.strokeStyle="#65efb3";ctx.fillStyle="#65efb3";
  for(const [a,b] of pairs){if(!visible(p[a],.3)||!visible(p[b],.3))continue;ctx.beginPath();ctx.moveTo(p[a].x*canvas.width,p[a].y*canvas.height);ctx.lineTo(p[b].x*canvas.width,p[b].y*canvas.height);ctx.stroke();}
  for(const i of [11,12,13,14,15,16,23,24,25,26,27,28]){if(!visible(p[i],.3))continue;ctx.beginPath();ctx.arc(p[i].x*canvas.width,p[i].y*canvas.height,Math.max(3,canvas.width*.006),0,Math.PI*2);ctx.fillStyle=selected?.includes(i)?"#65efb3":"#ffd166";ctx.fill();}
}
function point(p){return {x:p.x*video.videoWidth,y:p.y*video.videoHeight};}
function visible(p,min=.38){return p && Number.isFinite(p.x)&&Number.isFinite(p.y)&&(p.visibility??0)>=min&&p.x>=0&&p.x<=1&&p.y>=0&&p.y<=1;}
function tickRest(now=Date.now()){
  if(!session||paused) return;
  countdownTick(now);if(countdownUntil)return;
  const elapsed=now-lastRepAt;
  if(activeSet && activeSet.reps>0){
    $("restValue").textContent=elapsed<2000?"Active":Math.floor(elapsed/1000)+" s";
    if(elapsed>=SET_IDLE_MS) finishSet("Automatically ended after inactivity");
  } else $("restValue").textContent="Waiting";
}
function angle(a,b,c) {
  const v1=[a.x-b.x,a.y-b.y], v2=[c.x-b.x,c.y-b.y];
  const dot=v1[0]*v2[0]+v1[1]*v2[1], mag=Math.hypot(...v1)*Math.hypot(...v2);
  if(!mag) return 180;
  return Math.acos(clamp(dot/mag,-1,1))*180/Math.PI;
}
function speak(message) {
  if(!$("audioEnabled").checked || !("speechSynthesis" in window)) return;
  // Queue messages rather than interrupting a milestone with a set announcement.
  const utterance=new SpeechSynthesisUtterance(message); utterance.rate=1.05; utterance.lang="en-AU";
  try{speechSynthesis.speak(utterance);}catch(e){console.warn("Speech unavailable",e);}
}
function validInterval(value){
  const n=Number(value);return Number.isSafeInteger(n)&&n>0?n:null;
}
function updateAudioInterval(normalise=false){
  const n=validInterval($("audioInterval").value);
  if(n!==null){audioInterval=n;try{localStorage.setItem(AUDIO_INTERVAL_KEY,String(n));}catch(e){}}
  if(normalise)$("audioInterval").value=String(audioInterval);
}
function milestoneCheck() {
  if(reps>0 && reps%audioInterval===0 && reps!==lastSpoken){speak(String(reps));lastSpoken=reps;}
}
function updateStats(){
  $("setReps").textContent=reps; $("totalReps").textContent=total; $("setCount").textContent=sets;
}
function beginSet(){
  if(!session || activeSet) return;
  activeSet={start:new Date().toISOString(),reps:0};
  reps=0; lastSpoken=0;
  $("activityState").textContent="Set in progress";
  updateStats();
}
function finishSet(reason="Completed"){
  if(!activeSet) return;
  if(activeSet.reps>0){
    session.sets.push({...activeSet,end:new Date().toISOString(),reason});
    sets++;
    if(reason!=="Session ended") speak("Set complete. "+activeSet.reps+" repetitions");
  }
  activeSet=null; reps=0; resetMovement(); updateStats();
  if(session) $("activityState").textContent=paused?"Paused":"Resting — ready for the next set";
}
function addRep(){
  if(!session || paused || countdownUntil) return;
  if(!activeSet) beginSet();
  reps++; total++; activeSet.reps=reps; lastRepAt=Date.now();
  $("restValue").textContent="Active";
  updateStats(); milestoneCheck();diagnosticEvent("rep",{rep:reps,total});
  $("activityState").textContent="Set in progress";
}
// Use both relative elbow flexion and shoulder travel. The thresholds are
// deliberately provisional and test reports retain numeric evidence for tuning.
function measureSide(p,w,ids){
  const [s,e,r,h,k,f]=ids;
  const arm=[s,e,r].every(i=>visible(p[i],.38));
  const torso=[s,h].every(i=>visible(p[i],.3));
  if(!arm||!torso)return null;
  const sp=point(p[s]),ep=point(p[e]),rp=point(p[r]),hp=point(p[h]);
  const torsoLen=Math.hypot(sp.x-hp.x,sp.y-hp.y);
  const armLen=Math.hypot(sp.x-ep.x,sp.y-ep.y)+Math.hypot(ep.x-rp.x,ep.y-rp.y);
  if(torsoLen<video.videoWidth*.035||armLen<video.videoWidth*.035)return null;
  const tilt=Math.abs(sp.y-hp.y)/torsoLen;
  const foot=visible(p[f],.3)?point(p[f]):null;
  const bodyTilt=foot?Math.abs(sp.y-foot.y)/Math.max(1,Math.hypot(sp.x-foot.x,sp.y-foot.y)):null;
  const horizontal=tilt<.76&&(bodyTilt===null||bodyTilt<.79);
  const angle2=angle(sp,ep,rp);
  let angle3=null;
  if(w&&[s,e,r].every(i=>w[i]&&Number.isFinite(w[i].z))){
    const vec=(a,b)=>[a.x-b.x,a.y-b.y,a.z-b.z],u=vec(w[s],w[e]),v=vec(w[r],w[e]),mag=Math.hypot(...u)*Math.hypot(...v);
    if(mag>1e-6)angle3=Math.acos(clamp(u.reduce((sum,x,i)=>sum+x*v[i],0)/mag,-1,1))*180/Math.PI;
  }
  const score=[s,e,r,h].reduce((sum,i)=>sum+(p[i].visibility??0),0)/4;
  // Positive vertical shoulder-to-wrist separation, scaled to body size.
  return {ids,score,horizontal,tilt,bodyTilt,angle2,angle3,height:(rp.y-sp.y)/torsoLen,wristX:rp.x/torsoLen,wristY:rp.y/torsoLen,torsoLen};
}
const sideIds=[[11,13,15,23,25,27],[12,14,16,24,26,28]];
function rounded(x){return x===null||x===undefined?null:Math.round(x*1000)/1000;}
function onPose(result, now=Date.now()){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  const inSession=session&&!paused&&!countdownUntil;
  if(!result.landmarks?.length){poseStatus("Body not detected");$("angleValue").textContent="—";if(inSession)trackingLoss(now,"no_body");return;}
  const p=result.landmarks[0],w=result.worldLandmarks?.[0];
  const sides=sideIds.map(ids=>measureSide(p,w,ids));
  const confidence=sideIds.map(ids=>ids.map(i=>rounded(p[i]?.visibility)));
  const metrics={visibility:confidence,left:sides[0]?{a:rounded(sides[0].angle2),w:rounded(sides[0].angle3),h:rounded(sides[0].height),tilt:rounded(sides[0].tilt),bodyTilt:rounded(sides[0].bodyTilt)}:null,right:sides[1]?{a:rounded(sides[1].angle2),w:rounded(sides[1].angle3),h:rounded(sides[1].height),tilt:rounded(sides[1].tilt),bodyTilt:rounded(sides[1].bodyTilt)}:null};
  if(!bodyAnnounced&&p.some((pt,i)=>[11,12,23,24].includes(i)&&visible(pt,.5))){bodyAnnounced=true;speak("Body detected");}
  const usable=sides.filter(s=>s?.horizontal);
  if(!usable.length){
    drawPose(p);poseStatus(sides.some(Boolean)?"Body detected — get into push-up position":"Move fully into view",sides.some(Boolean));$("angleValue").textContent="—";
    if(inSession)trackingLoss(now,sides.some(Boolean)?"not_horizontal":"arm_or_torso_low_confidence",metrics);return;
  }
  // Keep one side during each rep to avoid angle jumps when the far arm disappears.
  let m=usable.find(s=>s.ids[0]===sideLock);
  if(!m){
    m=usable.sort((a,b)=>b.score-a.score)[0];
    if(sideLock!==null){resetMovement();diagnosticEvent("side_changed");}
    sideLock=m.ids[0];
  }
  drawPose(p,m.ids);
  if(lastValidAt&&now-lastValidAt>GAP_MS)resetMovement();
  sideLock=m.ids[0];lastValidAt=now;lostSince=0;
  const a=m.angle2;angleSmooth=angleSmooth===null?a:angleSmooth*.45+a*.55;
  $("angleValue").textContent=Math.round(angleSmooth)+"°";
  poseStatus("Push-up position detected",true);
  if(!inSession)return;
  if(!positionReady){
    if(!readySince)readySince=now;
    if(now-readySince<300){diagnosticSample(now,"stabilising",metrics);return;}
    positionReady=true;lossAnnounced=false;speak("Push-up position detected. Ready to train");diagnosticEvent("position_ready");
  }
  const current={a:angleSmooth,w:m.angle3,h:m.height};
  const looksExtended=current.a>=130||(current.w!==null&&current.w>=135);
  let status="waiting_for_extension";
  if(phase==="waiting"){
    if(looksExtended){phase="up";top={...current};status="top_acquired";}
  }else if(phase==="up"){
    const flex2=top.a-current.a;
    const flex3=top.w!==null&&current.w!==null?top.w-current.w:0;
    const drop=top.h-current.h;
    if((flex2>=23&&current.a<145)||(flex3>=25&&current.w<145)||(drop>=.17&&(flex2>=10||flex3>=10))){
      phase="down";downAt=now;bottom={...current};status="down_detected";diagnosticEvent("down",{side:sideLock,flex2:rounded(flex2),flex3:rounded(flex3),drop:rounded(drop)});
    }else{top.a=Math.max(top.a,current.a);if(current.w!==null)top.w=top.w===null?current.w:Math.max(top.w,current.w);top.h=Math.max(top.h,current.h);status="waiting_for_descent";}
  }else if(phase==="down"){
    bottom.a=Math.min(bottom.a,current.a);if(current.w!==null)bottom.w=bottom.w===null?current.w:Math.min(bottom.w,current.w);bottom.h=Math.min(bottom.h,current.h);
    const return2=top.a-current.a<=15&&current.a-bottom.a>=19;
    const return3=top.w!==null&&current.w!==null&&bottom.w!==null&&top.w-current.w<=15&&current.w-bottom.w>=20;
    const returnHeight=top.h-current.h<=.08&&current.h-bottom.h>=.13&&(current.a-bottom.a>=10||(current.w!==null&&bottom.w!==null&&current.w-bottom.w>=10));
    if(now-downAt>=240&&(return2||return3||returnHeight)){
      addRep();phase="up";top={...current};bottom=null;status="rep_counted";
    }else status="waiting_for_return";
  }
  diagnosticSample(now,status,{...metrics,side:sideLock,angle:rounded(current.a),height:rounded(current.h),top:top?{a:rounded(top.a),w:rounded(top.w),h:rounded(top.h)}:null});
}
async function loadPose(){
  if(landmarker) return;
  $("poseStatus").textContent="Loading pose model…";
  const {FilesetResolver,PoseLandmarker}=await import(MODEL_MODULE);
  const vision=await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
  const options={
    baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",delegate:"GPU"},
    runningMode:"VIDEO",numPoses:1
  };
  try{landmarker=await PoseLandmarker.createFromOptions(vision,options);}catch(e){options.baseOptions.delegate="CPU";landmarker=await PoseLandmarker.createFromOptions(vision,options);}
}
async function startCamera(){
  if(starting||stream)return;
  starting=true; $("cameraButton").disabled=true;
  // Speak from this direct tap to initialise audio on browsers that require interaction.
  speak("Starting camera");
  try{
    setStatus("Starting camera","Allow camera access");
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:"user"},width:{ideal:720},height:{ideal:1280}},audio:false});
    video.srcObject=stream; await video.play();
    $("videoMessage").hidden=true; bodyAnnounced=false; resetReadiness(); lastVideoTime=-1;
    setStatus("Camera on","Loading pose model…");
    await loadPose();
    $("cameraButton").textContent="Stop camera";
    $("sessionButton").disabled=false; setStatus("Camera on","Waiting for body");
    lastFrameAt=0;
    detectLoop();
  }catch(e){
    console.error(e); stopCamera();
    poseStatus("Camera/model unavailable");
    alert("Could not start camera tracking. Check camera permissions, internet and HTTPS. Details: "+e.message);
  }finally{starting=false;$("cameraButton").disabled=false;}
}
function detectLoop(){
  if(!stream) return;
  const now=performance.now();
  if(video.readyState>=2 && video.videoWidth && video.currentTime!==lastVideoTime && now-lastFrameAt>=50 && landmarker){
    lastVideoTime=video.currentTime;lastFrameAt=now;
    if(canvas.width!==video.videoWidth||canvas.height!==video.videoHeight){canvas.width=video.videoWidth;canvas.height=video.videoHeight;}
    try{onPose(landmarker.detectForVideo(video,now));}
    catch(e){console.error(e);poseStatus("Tracking error — restart camera");resetMovement();if(session&&!paused)togglePause();return;}
  }
  raf=requestAnimationFrame(detectLoop);
}
function stopCamera(){
  if(session) finishSession();
  cancelAnimationFrame(raf); if(stream) stream.getTracks().forEach(t=>t.stop());
  stream=null; video.srcObject=null; ctx.clearRect(0,0,canvas.width,canvas.height);
  $("videoMessage").hidden=false; $("cameraButton").textContent="Start camera";
  $("sessionButton").disabled=true; setStatus("Camera off","Waiting for camera");resetMovement();
}
function togglePause(){
  if(!session)return;
  paused=!paused;resetReadiness();lastRepAt=Date.now();countdownUntil=0;diagnosticEvent(paused?"paused":"resumed");
  $("pauseButton").textContent=paused?"Resume":"Pause";
  $("activityState").textContent=paused?"Paused":"Session active — begin push-ups";
  $("restValue").textContent=paused?"Paused":"Waiting";
  speak(paused?"Session paused":"Session resumed");
}
function startSession(){
  if(!stream || session || starting || !landmarker) return;
  session={start:new Date().toISOString(),sets:[]}; total=0;sets=0;reps=0;activeSet=null;paused=false;resetReadiness();lastRepAt=Date.now();
  countdownUntil=Date.now()+5000;countdownSpoken=5;lastSampleAt=0;
  report=$("recordDiagnostics").checked?{version:VERSION,startedAt:Date.now(),camera:{width:video.videoWidth,height:video.videoHeight},samples:[],events:[],truncated:false}:null;
  diagnosticEvent("session_started");
  $("pauseButton").disabled=false;$("pauseButton").textContent="Pause";$("cameraButton").disabled=true;
  $("sessionButton").disabled=true;$("finishSessionButton").disabled=false;$("finishSetButton").disabled=false;
  $("activityState").textContent="Starting in 5 seconds";
  updateStats(); speak("Session starts in five seconds");
}
function finishSession(){
  if(!session) return;
  countdownUntil=0;
  finishSet("Session ended");
  $("restValue").textContent="—";
  const completed={...session,end:new Date().toISOString(),totalReps:total,totalSets:sets};
  if(completed.totalReps>0){
    const all=JSON.parse(localStorage.getItem(STORAGE_KEY)||"[]");all.unshift(completed);
    localStorage.setItem(STORAGE_KEY,JSON.stringify(all.slice(0,200)));
  }
  if(report){diagnosticEvent("session_finished",{total,sets});report.finishedAt=Date.now();report.total=total;report.sets=sets;lastReport=report;report=null;
    try{localStorage.setItem(DIAG_KEY,JSON.stringify(lastReport));}catch(e){console.warn("Could not retain test report",e);}
    updateReportStatus();}
  session=null; paused=false; $("pauseButton").disabled=true;$("pauseButton").textContent="Pause";$("cameraButton").disabled=false; $("sessionButton").disabled=!stream;$("finishSessionButton").disabled=true;$("finishSetButton").disabled=true;
  $("activityState").textContent="Session finished"; speak("Session finished. "+total+" repetitions");
  renderHistory();
}
function updateReportStatus(){
  $("exportDiagnostics").disabled=!lastReport;
  $("diagnosticStatus").textContent=lastReport?"Latest test: "+lastReport.total+" counted, "+lastReport.samples.length+" samples. Ready to export.":"Start a session to record a test report.";
}
async function exportReport(){
  if(!lastReport)return;
  const file=new File([JSON.stringify(lastReport,null,2)],"dojo-tracker-test-v03.json",{type:"application/json"});
  try{if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:"Dojo Tracker test report"});return;}}catch(e){if(e.name==="AbortError")return;}
  const url=URL.createObjectURL(file),a=document.createElement("a");a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function renderHistory(){
  const all=JSON.parse(localStorage.getItem(STORAGE_KEY)||"[]"), host=$("history");
  if(!all.length){host.className="history-empty";host.textContent="Your completed sessions will appear here.";return;}
  host.className="";
  host.innerHTML=all.slice(0,8).map(s=>`<div class="history-item"><div><strong>${new Date(s.start).toLocaleString()}</strong><span>${s.totalSets} sets</span></div><strong>${s.totalReps} reps</strong></div>`).join("");
}
function exportCSV(){
  const all=JSON.parse(localStorage.getItem(STORAGE_KEY)||"[]");
  const rows=[["Session start","Session end","Set","Reps","Set start","Set end"]];
  all.forEach(s=>s.sets.forEach((set,i)=>rows.push([s.start,s.end,i+1,set.reps,set.start,set.end])));
  const csv=rows.map(r=>r.map(v=>`"${String(v??"").replaceAll('"','""')}"`).join(",")).join("\r\n");
  const blob=new Blob([csv],{type:"text/csv"}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="dojo-tracker-training.csv";a.click();URL.revokeObjectURL(url);
}
try{audioInterval=validInterval(localStorage.getItem(AUDIO_INTERVAL_KEY))??1;}catch(e){}
$("audioInterval").value=String(audioInterval);
$("audioInterval").addEventListener("input",()=>updateAudioInterval());
$("audioInterval").addEventListener("change",()=>updateAudioInterval(true));
try{lastReport=JSON.parse(localStorage.getItem(DIAG_KEY)||"null");}catch(e){}
updateReportStatus();
$("exportDiagnostics").addEventListener("click",exportReport);
setInterval(tickRest,250);
$("pauseButton").addEventListener("click",togglePause);
$("testAudio").addEventListener("click",()=>speak("Dojo Tracker audio test. Ten repetitions."));
$("cameraButton").addEventListener("click",()=>stream?stopCamera():startCamera());
$("sessionButton").addEventListener("click",startSession);
$("finishSetButton").addEventListener("click",()=>finishSet("Manually finished"));
$("finishSessionButton").addEventListener("click",finishSession);
$("exportButton").addEventListener("click",exportCSV);
$("clearHistoryButton").addEventListener("click",()=>{if(confirm("Delete all training history saved in this browser?")){localStorage.removeItem(STORAGE_KEY);renderHistory();}});
window.addEventListener("pagehide",()=>{if(stream)stopCamera();});
document.addEventListener("visibilitychange",()=>{if(document.hidden&&session&&!paused)togglePause();});
if("serviceWorker" in navigator) window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(console.warn));
renderHistory();updateStats();
