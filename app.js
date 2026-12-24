import { FilesetResolver, PoseLandmarker } from "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";

const $ = (id) => document.getElementById(id);
const video = $("camera"), canvas = $("overlay"), ctx = canvas.getContext("2d");
const STORAGE_KEY = "dojoTrackerSessionsV1";
let stream = null, landmarker = null, raf = 0, lastVideoTime = -1;
let session = null, activeSet = null, reps = 0, total = 0, sets = 0;
let phase = "up", lastRepAt = 0, lastPoseAt = 0, inactivityTimer = null;
let lastSpoken = 0, isRunning = false, angleSmooth = null;
const SET_IDLE_MS = 12000;
const clamp = (n,a,b)=>Math.max(a,Math.min(b,n));

function setStatus(text, pose="") { $("cameraStatus").textContent=text; if(pose) $("poseStatus").textContent=pose; }
function angle(a,b,c) {
  const v1=[a.x-b.x,a.y-b.y], v2=[c.x-b.x,c.y-b.y];
  const dot=v1[0]*v2[0]+v1[1]*v2[1], mag=Math.hypot(...v1)*Math.hypot(...v2);
  if(!mag) return 180;
  return Math.acos(clamp(dot/mag,-1,1))*180/Math.PI;
}
function speak(message) {
  if(!$("audioEnabled").checked || !("speechSynthesis" in window)) return;
  speechSynthesis.cancel();
  const utterance=new SpeechSynthesisUtterance(message); utterance.rate=1.05;
  speechSynthesis.speak(utterance);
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
  reps=0; lastSpoken=0; phase="up";
  $("activityState").textContent="Set in progress";
  updateStats();
}
function finishSet(reason="Completed"){
  if(!activeSet) return;
  if(activeSet.reps>0){
    session.sets.push({...activeSet,end:new Date().toISOString(),reason});
    sets++;
  }
  activeSet=null; reps=0; phase="up"; updateStats();
  if(session) $("activityState").textContent="Resting — ready for the next set";
}
function addRep(){
  if(!session) return;
  if(!activeSet) beginSet();
  reps++; total++; activeSet.reps=reps; lastRepAt=Date.now();
  $("restValue").textContent="Active";
  updateStats(); milestoneCheck();
  $("activityState").textContent="Set in progress";
}
function onPose(result){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  if(!result.landmarks?.length){ $("poseStatus").textContent="Body not detected"; return; }
  const p=result.landmarks[0];
  // Pose indices: shoulder 11/12, elbow 13/14, wrist 15/16.
  const left=angle(p[11],p[13],p[15]), right=angle(p[12],p[14],p[16]);
  const leftOK=p[11].visibility>.55&&p[13].visibility>.55&&p[15].visibility>.55;
  const rightOK=p[12].visibility>.55&&p[14].visibility>.55&&p[16].visibility>.55;
  if(!leftOK&&!rightOK){$("poseStatus").textContent="Move fully into view";return;}
  const a=leftOK&&rightOK?(left+right)/2:(leftOK?left:right);
  angleSmooth=angleSmooth===null?a:angleSmooth*.65+a*.35;
  $("angleValue").textContent=Math.round(angleSmooth)+"°";
  $("poseStatus").textContent="Body detected";
  lastPoseAt=Date.now();
  if(!session) return;
  // Initial prototype: one complete rep is an extended-arm position -> bent-arm position -> extended-arm position.
  if(angleSmooth>150) {
    if(phase==="down") { addRep(); phase="up"; }
  } else if(angleSmooth<100 && phase==="up") {
    phase="down";
    if(!activeSet) beginSet();
  }
  if(activeSet && Date.now()-lastRepAt>SET_IDLE_MS && activeSet.reps>0){
    finishSet("Automatically ended after inactivity");
  }
}
async function loadPose(){
  if(landmarker) return;
  $("poseStatus").textContent="Loading pose model…";
  const vision=await FilesetResolver.forVisionTasks("https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm");
  landmarker=await PoseLandmarker.createFromOptions(vision,{
    baseOptions:{modelAssetPath:"https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task",delegate:"GPU"},
    runningMode:"VIDEO",numPoses:1
  });
}
async function startCamera(){
  try{
    await loadPose();
    stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:"user",width:{ideal:1280},height:{ideal:720}},audio:false});
    video.srcObject=stream; await video.play();
    $("videoMessage").hidden=true; $("cameraButton").textContent="Stop camera";
    $("sessionButton").disabled=false; setStatus("Camera on","Waiting for body");
    canvas.width=video.videoWidth; canvas.height=video.videoHeight;
    detectLoop();
  }catch(e){
    console.error(e); $("poseStatus").textContent="Camera/model unavailable";
    alert("Could not start the camera or load the pose model. Allow camera access and use the app from an HTTPS address. Details: "+e.message);
  }
}
function detectLoop(){
  if(!stream) return;
  if(video.currentTime!==lastVideoTime && landmarker){
    lastVideoTime=video.currentTime;
    const result=landmarker.detectForVideo(video,performance.now());
    onPose(result);
  }
  raf=requestAnimationFrame(detectLoop);
}
function stopCamera(){
  cancelAnimationFrame(raf); if(stream) stream.getTracks().forEach(t=>t.stop());
  stream=null; video.srcObject=null; ctx.clearRect(0,0,canvas.width,canvas.height);
  $("videoMessage").hidden=false; $("cameraButton").textContent="Start camera";
  $("sessionButton").disabled=true; setStatus("Camera off","Waiting for camera");
}
function startSession(){
  if(!stream || session) return;
  session={start:new Date().toISOString(),sets:[]}; total=0;sets=0;reps=0;activeSet=null;phase="up";lastRepAt=Date.now();angleSmooth=null;
  $("sessionButton").disabled=true;$("finishSessionButton").disabled=false;$("finishSetButton").disabled=false;
  $("activityState").textContent="Session active — begin your push-ups";
  updateStats(); speak("Session started");
}
function finishSession(){
  if(!session) return;
  finishSet("Session ended");
  const completed={...session,end:new Date().toISOString(),totalReps:total,totalSets:sets};
  if(completed.totalReps>0){
    const all=JSON.parse(localStorage.getItem(STORAGE_KEY)||"[]");all.unshift(completed);
    localStorage.setItem(STORAGE_KEY,JSON.stringify(all.slice(0,200)));
  }
  session=null; $("sessionButton").disabled=!stream;$("finishSessionButton").disabled=true;$("finishSetButton").disabled=true;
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
$("cameraButton").addEventListener("click",()=>stream?stopCamera():startCamera());
$("sessionButton").addEventListener("click",startSession);
$("finishSetButton").addEventListener("click",()=>finishSet("Manually finished"));
$("finishSessionButton").addEventListener("click",finishSession);
$("exportButton").addEventListener("click",exportCSV);
$("clearHistoryButton").addEventListener("click",()=>{if(confirm("Delete all training history saved in this browser?")){localStorage.removeItem(STORAGE_KEY);renderHistory();}});
window.addEventListener("beforeunload",()=>{if(stream)stopCamera();});
if("serviceWorker" in navigator) window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(console.warn));
renderHistory();updateStats();
