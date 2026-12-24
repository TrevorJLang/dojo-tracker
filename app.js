const MODEL_MODULE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";

const $ = (id) => document.getElementById(id);
const video = $("camera"), canvas = $("overlay"), ctx = canvas.getContext("2d");
const STORAGE_KEY = "dojoTrackerSessionsV1";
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
function resetMovement(){phase="waiting";angleSmooth=null;}
function point(p){return {x:p.x*video.videoWidth,y:p.y*video.videoHeight};}
function visible(p){return p && p.visibility>.55 && p.x>=.01 && p.x<=.99 && p.y>=.01 && p.y<=.99;}
function tickRest(now=Date.now()){
  if(!session||paused) return;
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
function milestoneCheck() {
  const milestones=$("milestones").value.split(",").map(x=>parseInt(x.trim(),10)).filter(Number.isFinite);
  if(milestones.includes(reps) && reps!==lastSpoken){ speak(String(reps)); lastSpoken=reps; }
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
  if(!session || paused) return;
  if(!activeSet) beginSet();
  reps++; total++; activeSet.reps=reps; lastRepAt=Date.now();
  $("restValue").textContent="Active";
  updateStats(); milestoneCheck();
  $("activityState").textContent="Set in progress";
}
function onPose(result, now=Date.now()){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  if(!result.landmarks?.length){poseStatus("Body not detected");$("angleValue").textContent="—";resetMovement();return;}
  const p=result.landmarks[0];
  // Select a visible side. Correct normalized coordinates for the actual camera aspect ratio.
  const sides=[[11,13,15,23,27],[12,14,16,24,28]].filter(ids=>ids.every(i=>visible(p[i])));
  if(!sides.length){poseStatus("Move fully into view");$("angleValue").textContent="—";resetMovement();return;}
  poseStatus("Body detected",true);
  if(!bodyAnnounced){bodyAnnounced=true;speak("Body detected");}
  // A shoulder-to-ankle line roughly parallel to the ground rejects standing arm movements.
  const usable=sides.filter(ids=>{
    const shoulder=point(p[ids[0]]),ankle=point(p[ids[4]]);
    return Math.abs(shoulder.y-ankle.y)<Math.abs(shoulder.x-ankle.x)*.8;
  });
  if(!usable.length){resetMovement(); $("angleValue").textContent="—";return;}
  const ids=usable.sort((a,b)=>b.reduce((n,i)=>n+p[i].visibility,0)-a.reduce((n,i)=>n+p[i].visibility,0))[0];
  const a=angle(...ids.slice(0,3).map(i=>point(p[i])));
  if(now-lastPoseAt>1000) resetMovement();
  lastPoseAt=now;
  angleSmooth=angleSmooth===null?a:angleSmooth*.65+a*.35;
  $("angleValue").textContent=Math.round(angleSmooth)+"°";
  if(!session || paused) return;
  // Require a visible extended position before accepting a down/up cycle.
  if(angleSmooth>150){
    if(phase==="down"){addRep();phase="up";}
    else if(phase==="waiting") phase="up";
  }else if(angleSmooth<100 && phase==="up"){
    phase="down";
  }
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
    $("videoMessage").hidden=true; bodyAnnounced=false; resetMovement(); lastVideoTime=-1;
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
  paused=!paused;resetMovement();lastRepAt=Date.now();
  $("pauseButton").textContent=paused?"Resume":"Pause";
  $("activityState").textContent=paused?"Paused":"Session active — begin push-ups";
  $("restValue").textContent=paused?"Paused":"Waiting";
  speak(paused?"Session paused":"Session resumed");
}
function startSession(){
  if(!stream || session || starting || !landmarker) return;
  session={start:new Date().toISOString(),sets:[]}; total=0;sets=0;reps=0;activeSet=null;paused=false;resetMovement();lastRepAt=Date.now();
  $("pauseButton").disabled=false;$("pauseButton").textContent="Pause";$("cameraButton").disabled=true;
  $("sessionButton").disabled=true;$("finishSessionButton").disabled=false;$("finishSetButton").disabled=false;
  $("activityState").textContent="Session active — begin your push-ups";
  updateStats(); speak("Session started");
}
function finishSession(){
  if(!session) return;
  finishSet("Session ended");
  $("restValue").textContent="—";
  const completed={...session,end:new Date().toISOString(),totalReps:total,totalSets:sets};
  if(completed.totalReps>0){
    const all=JSON.parse(localStorage.getItem(STORAGE_KEY)||"[]");all.unshift(completed);
    localStorage.setItem(STORAGE_KEY,JSON.stringify(all.slice(0,200)));
  }
  session=null; paused=false; $("pauseButton").disabled=true;$("pauseButton").textContent="Pause";$("cameraButton").disabled=false; $("sessionButton").disabled=!stream;$("finishSessionButton").disabled=true;$("finishSetButton").disabled=true;
  $("activityState").textContent="Session finished"; speak("Session finished. "+total+" repetitions");
  renderHistory();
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
setInterval(tickRest,500);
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
