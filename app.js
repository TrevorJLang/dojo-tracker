const MODEL_MODULE = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";

const $ = (id) => document.getElementById(id);
const video = $("camera"), canvas = $("overlay"), ctx = canvas.getContext("2d");
const STORAGE_KEY = "dojoTrackerSessionsV1";
const DIAG_KEY = "dojoTrackerDiagnosticV3";
const VERSION = "0.7.4";
const AUDIO_INTERVAL_KEY = "dojoTrackerAudioInterval";
let audioInterval = 1;
const STRICTNESS_KEY="dojoTrackerPushupStrictness", FAIL_AUDIO_KEY="dojoTrackerAnnounceFailures";
let strictness=5, failedTotal=0;
const SQUAT_STRICTNESS_KEY="dojoTrackerSquatStrictness", EXERCISE_KEY="dojoTrackerExercise";
let exercise="pushups", squatHeightSmooth=null, squatPeak=null, squatOutlierSince=0;
const exerciseName=(value=exercise)=>value==="auto"?"Combined":value==="crunches"?"Crunches":value==="squats"?"Squats":"Push-ups";
const CRUNCH_STRICTNESS_KEY="dojoTrackerCrunchStrictness";
const strictnessKey=(value=exercise)=>value==="crunches"?CRUNCH_STRICTNESS_KEY:value==="squats"?SQUAT_STRICTNESS_KEY:STRICTNESS_KEY;
const EXERCISES=["pushups","squats","crunches"];
const autoLevelControls={pushups:["autoPushLevel","autoPushValue"],squats:["autoSquatLevel","autoSquatValue"],crunches:["autoCrunchLevel","autoCrunchValue"]};
let mode="pushups",autoActive=null,autoCandidate=null,autoCandidateSince=0,autoUncertainSince=0,autoFrameAt=0,autoLevels={pushups:5,squats:5,crunches:5};
let exerciseTotals=emptyExerciseTotals();
function emptyExerciseTotals(){return Object.fromEntries(EXERCISES.map(e=>[e,{reps:0,failed:0,sets:0}]));}
function getLevel(e){try{const n=Number(localStorage.getItem(strictnessKey(e)));return Number.isInteger(n)&&n>=1&&n<=10?n:5;}catch(e){return 5;}}
function resetAuto(){autoActive=null;autoCandidate=null;autoCandidateSince=0;autoUncertainSince=0;autoFrameAt=0;}
function resetAutoCandidate(){autoCandidate=null;autoCandidateSince=0;autoUncertainSince=0;}
function refreshAutoLevels(){for(const e of EXERCISES){autoLevels[e]=getLevel(e);const [input,label]=autoLevelControls[e];$(input).value=String(autoLevels[e]);$(label).textContent=autoLevels[e];}}
function lockAutoLevels(lock){for(const e of EXERCISES)$(autoLevelControls[e][0]).disabled=lock;}
function setAutoLevel(e,value){if(session)return;const n=Number(value);if(!Number.isInteger(n)||n<1||n>10)return;autoLevels[e]=n;try{localStorage.setItem(strictnessKey(e),String(n));}catch(e){}const [input,label]=autoLevelControls[e];$(input).value=String(n);$(label).textContent=n;}

let crunchLiftSmooth=null,crunchGeometrySince=0,crunchReferenceLocked=false;
const exercisePosition=()=>exercise==="crunches"?"crunch position, lying on your back with knees bent":exercise==="squats"?"standing position":"push-up position";
let report=null, lastReport=null, lastSampleAt=0, countdownUntil=0, countdownSpoken=0;
let positionReady=false, readySince=0, lostSince=0, lossAnnounced=false;
let sideLock=null, top=null, bottom=null, downAt=0, lastValidAt=0;
const MAX_SAMPLES=6000, SAMPLE_MS=100, GAP_MS=1100;
let returnPeak=null, lastCountAt=0, missingSideAt=0;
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
function resetMovement(){phase="waiting";angleSmooth=null;top=null;bottom=null;downAt=0;sideLock=null;returnPeak=null;missingSideAt=0;squatHeightSmooth=null;squatPeak=null;squatOutlierSince=0;crunchLiftSmooth=null;crunchGeometrySince=0;crunchReferenceLocked=false;}
function resetReadiness(){resetMovement();positionReady=false;readySince=0;lostSince=0;lossAnnounced=false;lastValidAt=0;}
function diagnosticEvent(type,detail={},target=report){
  if(target&&$("recordDiagnostics").checked&&target.events.length<6000){
    target.events.push({ms:Date.now()-target.startedAt,type,...detail});
    if(target===lastReport&&target.finishedAt){try{localStorage.setItem(DIAG_KEY,JSON.stringify(target));}catch(e){}}
  }
}
function diagnosticSample(now,status,metrics={}){
  if(!report||!$("recordDiagnostics").checked||now-lastSampleAt<SAMPLE_MS)return;
  lastSampleAt=now;
  if(report.samples.length>=MAX_SAMPLES){report.truncated=true;return;}
  report.samples.push({ms:now-report.startedAt,status,phase,total,exercise,...metrics});
}
function countdownTick(now=Date.now()){
  if(!session||paused||!countdownUntil)return;
  const remaining=Math.ceil((countdownUntil-now)/1000);
  if(remaining<=0){countdownUntil=0;resetReadiness();if(mode==="auto"){resetAutoCandidate();$("activityState").textContent="Waiting for an exercise";speak("Get into your first exercise position");}else{$("activityState").textContent="Waiting for "+exercisePosition();speak("Get into "+exercisePosition());}diagnosticEvent("countdown_finished");}
  else if(remaining!==countdownSpoken){countdownSpoken=remaining;$("activityState").textContent="Starting in "+remaining+" seconds";if(remaining<=3)speak(String(remaining),"countdown");}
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
  if(activeSet && (activeSet.reps>0||activeSet.failed>0)){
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
// A single in-flight utterance, a bounded priority feedback queue, and only
// the latest pending repetition announcement. Never build a long count backlog.
let speechActive=null, pendingRep=null, feedbackQueue=[], speechId=0, speechWatchdog=null;
function speechEvent(job,type,detail={}){
  diagnosticEvent(type,{id:job.id,kind:job.kind,message:job.message,...detail},job.report);
}
function dropSpeech(job,reason){if(job)speechEvent(job,"audio_dropped",{reason});}
function pumpSpeech(){
  if(speechActive||!$("audioEnabled").checked||!("speechSynthesis" in window))return;
  let job=feedbackQueue.shift()||pendingRep;
  if(job===pendingRep)pendingRep=null;
  if(!job)return;
  const age=Date.now()-job.requested;
  if(age>((job.kind==="rep"||job.kind==="fail")?1500:job.kind==="countdown"?1200:10000)){dropSpeech(job,"stale");pumpSpeech();return;}
  speechActive=job;
  const utterance=new SpeechSynthesisUtterance(job.message);
  utterance.rate=(job.kind==="rep"||job.kind==="fail")?1.22:1.05;utterance.lang="en-AU";
  const done=(type,detail={})=>{
    if(speechActive!==job)return;
    clearTimeout(speechWatchdog);speechWatchdog=null;
    speechEvent(job,type,detail);speechActive=null;pumpSpeech();
  };
  utterance.onstart=()=>speechEvent(job,"audio_start",{delayMs:Date.now()-job.requested});
  utterance.onend=()=>done("audio_end",{elapsedMs:Date.now()-job.requested});
  utterance.onerror=e=>done("audio_error",{error:e.error||"unknown"});
  speechWatchdog=setTimeout(()=>{if(speechActive!==job)return;speechActive=null;speechEvent(job,"audio_timeout");try{speechSynthesis.cancel();}catch(e){}pumpSpeech();},(job.kind==="rep"||job.kind==="fail")?2200:10000);
  try{speechSynthesis.speak(utterance);}catch(e){done("audio_error",{error:String(e)});}
}
function speak(message,kind="feedback"){
  if(!$("audioEnabled").checked||!("speechSynthesis" in window))return;
  const job={id:++speechId,message,kind,requested:Date.now(),report};
  speechEvent(job,"audio_request");
  if(kind==="rep"||kind==="fail"){
    dropSpeech(pendingRep,"superseded_by_new_attempt");pendingRep=job;
  }else{
    if(kind!=="countdown"){dropSpeech(pendingRep,"priority_feedback");pendingRep=null;}
    if(kind==="priority"){for(const waiting of feedbackQueue)dropSpeech(waiting,"superseded_by_summary");feedbackQueue=[];}
    if(feedbackQueue.length>=3)dropSpeech(feedbackQueue.shift(),"queue_limit");
    feedbackQueue.push(job);
  }
  pumpSpeech();
}
function clearPendingCounts(reason){dropSpeech(pendingRep,reason);pendingRep=null;}
function validInterval(value){
  const n=Number(value);return Number.isSafeInteger(n)&&n>0?n:null;
}
function updateAudioInterval(normalise=false){
  const n=validInterval($("audioInterval").value);
  if(n!==null){audioInterval=n;try{localStorage.setItem(AUDIO_INTERVAL_KEY,String(n));}catch(e){}}
  if(normalise)$("audioInterval").value=String(audioInterval);
}
function milestoneCheck() {
  if(reps>0 && reps%audioInterval===0 && reps!==lastSpoken){speak(String(reps),"rep");lastSpoken=reps;}
}
function updateStats(){
  $("setReps").textContent=reps; $("totalReps").textContent=total; $("setCount").textContent=sets; $("failedTotal").textContent=failedTotal;
  for(const [e,id] of [["pushups","autoPushups"],["squats","autoSquats"],["crunches","autoCrunches"]]){const c=exerciseTotals[e];$(id).textContent=exerciseName(e)+" "+c.reps+(c.failed?" ("+c.failed+" failed)":"");}
}
function beginSet(){
  if(!session || activeSet) return;
  activeSet={start:new Date().toISOString(),reps:0,failed:0,strictness,exercise};
  reps=0; lastSpoken=0;
  $("activityState").textContent="Set in progress";
  updateStats();
}
function finishSet(reason="Completed"){
  if(!activeSet) return;
  clearPendingCounts("set_finished");
  if(activeSet.reps>0||activeSet.failed>0){
    session.sets.push({...activeSet,end:new Date().toISOString(),reason});
    sets++;if(mode==="auto")exerciseTotals[activeSet.exercise].sets++;
    if(reason!=="Session ended") speak((mode==="auto"?exerciseName(activeSet.exercise)+" set complete. ":"Set complete. ")+activeSet.reps+" repetitions"+(activeSet.failed?", "+activeSet.failed+" failed":""),"priority");
  }
  activeSet=null; reps=0; resetMovement(); updateStats();
  if(session) $("activityState").textContent=paused?"Paused":"Resting — ready for the next set";
}
function addRep(){
  if(!session || paused || countdownUntil) return;
  if(!activeSet) beginSet();
  reps++; total++; activeSet.reps=reps;if(mode==="auto")exerciseTotals[exercise].reps++; lastRepAt=Date.now();lastCountAt=lastRepAt;
  $("restValue").textContent="Active";
  updateStats();diagnosticEvent("rep",{exercise,rep:reps,total});milestoneCheck();
  $("activityState").textContent="Set in progress";
}
function addFailure(reason,metrics){
  if(!session||paused||countdownUntil)return;
  if(!activeSet)beginSet();
  activeSet.failed++;failedTotal++;if(mode==="auto")exerciseTotals[exercise].failed++;lastRepAt=Date.now();lastCountAt=lastRepAt;
  $("restValue").textContent="Active";updateStats();
  $("activityState").textContent="Failed attempt — "+reason;
  diagnosticEvent("failed_rep",{exercise,reason,failedTotal,strictness,...metrics});
  if($("announceFailures").checked)speak("Fail","fail");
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
  if(mode==="auto")return onAutoPose(result,now);
  return dispatchPose(result,now);
}
function dispatchPose(result,now){
  if(exercise==="squats")return onSquatPose(result,now);
  if(exercise==="crunches")return onCrunchPose(result,now);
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
  if(m)missingSideAt=0;
  if(!m){
    m=usable.sort((a,b)=>b.score-a.score)[0];
    if(sideLock!==null){
      if(!missingSideAt)missingSideAt=now;
      if(now-missingSideAt<350){drawPose(p,m.ids);if(inSession)trackingLoss(now,"brief_side_occlusion",metrics);return;}
      resetMovement();diagnosticEvent("side_changed");
    }
    sideLock=m.ids[0];
  }
  drawPose(p,m.ids);
  if(lastValidAt&&now-lastValidAt>GAP_MS)resetMovement();
  sideLock=m.ids[0];lastValidAt=now;lostSince=0;
  const a=m.angle2;angleSmooth=angleSmooth===null?a:angleSmooth*.30+a*.70;
  $("angleValue").textContent=Math.round(angleSmooth)+"°";
  poseStatus("Push-up position detected",true);
  if(!inSession)return;
  if(!positionReady){
    if(!readySince)readySince=now;
    if(now-readySince<300){diagnosticSample(now,"stabilising",metrics);return;}
    positionReady=true;lossAnnounced=false;speak("Push-up position detected. Ready to train");diagnosticEvent("position_ready",{exercise});
  }
  const current={a:angleSmooth,w:m.angle3,h:m.height};
  const status=trackCycle(current,now);
  diagnosticSample(now,status,{...metrics,side:sideLock,angle:rounded(current.a),height:rounded(current.h),top:top?{a:rounded(top.a),w:rounded(top.w),h:rounded(top.h)}:null});
}
// Auto selection deliberately looks for a starting posture, not simply
// the largest confidence score. Once selected, the proven single-exercise
// detector owns the repetition until another starting posture is stable.
function classifyAutoPose(result){
  const p=result.landmarks?.[0];if(!p)return {start:null,hold:[]};
  const w=result.worldLandmarks?.[0],hold=[];
  const squats=squatSides.map(ids=>measureSquatSide(p,ids)).filter(Boolean);
  const crunches=crunchSides.map(ids=>measureCrunchSide(p,ids)).filter(Boolean);
  const pushes=sideIds.map(ids=>{
    const m=measureSide(p,w,ids);if(!m?.horizontal)return null;
    const [s,e,r,h,k,f]=ids;
    // A plank has a long, approximately horizontal leg if it is visible;
    // a crouch with hands on the floor is not a push-up starting posture.
    const hp=point(p[h]),sp=point(p[s]),rp=point(p[r]);
    const leg=visible(p[f],.30)?point(p[f]):null;
    const knee=visible(p[k],.38)?point(p[k]):null;
    const legAligned=leg?Math.abs(leg.x-hp.x)>=m.torsoLen*.65&&Math.abs(leg.y-hp.y)<=m.torsoLen*.85&&((leg.x-hp.x)*(sp.x-hp.x)<0):knee?Math.abs(knee.x-hp.x)>=m.torsoLen*.40&&Math.abs(knee.y-hp.y)<=m.torsoLen*.65&&((knee.x-hp.x)*(sp.x-hp.x)<0):false;
    const kneesAligned=!knee||Math.abs(knee.y-hp.y)<=m.torsoLen*.52;
    const supporting=(rp.y-hp.y)/m.torsoLen>=-.12&&m.height>=.04&&Math.abs(rp.x-sp.x)<=m.torsoLen*.85;
    return {m,legAligned:legAligned&&kneesAligned,supporting};
  }).filter(Boolean);
  const plank=pushes.some(q=>q.legAligned&&q.supporting);
  const crunch=crunches.some(m=>m.usable);
  const upright=squats.some(m=>m.upright);
  if(upright)hold.push("squats");
  if(plank)hold.push("pushups");
  if(crunch)hold.push("crunches");
  const standing=squats.some(m=>m.standing);
  const pushStart=pushes.some(q=>q.legAligned&&q.supporting&&(q.m.angle2>=125||q.m.angle3>=130));
  const crunchStart=crunches.some(m=>m.lying);
  // A standing leg is distinctive. Otherwise don't choose between two
  // convincing floor postures; wait for a clearer view.
  const start=standing&&!plank&&!crunchStart?"squats":pushStart&&!crunchStart?"pushups":crunchStart&&!plank?"crunches":null;
  return {start,hold};
}
function onAutoPose(result,now){
  const p=result.landmarks?.[0],kind=classifyAutoPose(result);
  if(p&&!bodyAnnounced&&p.some((pt,i)=>[11,12,23,24].includes(i)&&visible(pt,.5))){bodyAnnounced=true;speak("Body detected");}
  const inSession=session&&!paused&&!countdownUntil;
  if(!inSession){
    ctx.clearRect(0,0,canvas.width,canvas.height);if(p)drawPose(p);
    poseStatus(kind.start?exerciseName(kind.start)+" position in view":p?"Waiting for a clear exercise position":"Body not detected",!!kind.start);
    return;
  }
  if(autoFrameAt&&now-autoFrameAt>GAP_MS){resetAuto();resetReadiness();}autoFrameAt=now;
  const alternative=kind.start&&kind.start!==autoActive?kind.start:null;
  if(alternative){
    if(autoCandidate!==alternative){autoCandidate=alternative;autoCandidateSince=now;resetReadiness();}
    // Immediately discard a half-finished movement if changing posture.
    // Do not finish the previous set until the new posture is confirmed.
    if(!autoUncertainSince)autoUncertainSince=now;
    if(now-autoCandidateSince>=500){
      if(activeSet&&activeSet.exercise!==alternative)finishSet("Exercise changed");
      diagnosticEvent("exercise_changed",{from:autoActive,to:alternative});
      autoActive=alternative;exercise=alternative;strictness=autoLevels[alternative];
      resetReadiness();resetAutoCandidate();lastCountAt=0;
      $("angleLabel").textContent=exercise==="squats"?"Knee angle":exercise==="crunches"?"Hip angle":"Elbow angle";
      $("activityState").textContent="Detected "+exerciseName()+" — hold starting position";
      // Existing position-ready cue announces the recognised exercise.
      dispatchPose(result,now);return;
    }
  }else if(autoActive&&kind.hold.includes(autoActive)){
    if(autoUncertainSince&&now-autoUncertainSince>=300)resetReadiness();
    resetAutoCandidate();dispatchPose(result,now);return;
  }else{
    autoCandidate=null;autoCandidateSince=0;
    if(!autoUncertainSince)autoUncertainSince=now;
    if(now-autoUncertainSince>=300)resetReadiness();
    if(now-autoUncertainSince>=GAP_MS){
      // Reacquire after occlusion or repositioning, but preserve the set
      // until a new exercise is confirmed or the usual idle timer expires.
      autoActive=null;
    }
  }
  ctx.clearRect(0,0,canvas.width,canvas.height);if(p)drawPose(p);
  $("angleValue").textContent="—";
  poseStatus(alternative?"Checking "+exerciseName(alternative)+" position":p?"Repositioning — no reps counted":"Body not detected");
  diagnosticSample(now,"auto_wait",{candidate:alternative,active:autoActive,eligible:kind.hold});
}
// Crunches: projected shoulder lift and torso-to-thigh flexion, relative
// to a settled lying reference. Feet, arms and head are not needed.
const crunchSides=[[11,23,25],[12,24,26]];
function measureCrunchSide(p,ids){
  if(!ids.every(i=>visible(p[i],.38)))return null;
  const [sp,hp,kp]=ids.map(i=>point(p[i]));
  const torso=Math.hypot(sp.x-hp.x,sp.y-hp.y);
  const thigh=Math.hypot(kp.x-hp.x,kp.y-hp.y);
  if(torso<video.videoWidth*.075||thigh<video.videoWidth*.055||thigh/torso<.45||thigh/torso>2.1)return null;
  const lift=(hp.y-sp.y)/torso, kneeLift=(hp.y-kp.y)/thigh;
  // Knees must be raised and on the opposite side of the hips from the
  // shoulders at rest. Allow the shoulder to approach vertical on a curl.
  const opposite=(sp.x-hp.x)*(kp.x-hp.x)<=0;
  const usable=kneeLift>=.35&&lift>=-.25&&(opposite||lift>=.65);
  const lying=usable&&opposite&&lift<=.28;
  return {ids,score:ids.reduce((n,i)=>n+p[i].visibility,0)/3,a:angle(sp,hp,kp),h:lift,len:torso,thigh,hx:hp.x,hy:hp.y,kx:kp.x,ky:kp.y,usable,lying};
}
function onCrunchPose(result,now){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  const inSession=session&&!paused&&!countdownUntil;
  if(!result.landmarks?.length){poseStatus("Body not detected");$("angleValue").textContent="—";if(inSession)trackingLoss(now,"no_body");return;}
  const p=result.landmarks[0],sides=crunchSides.map(ids=>measureCrunchSide(p,ids));
  if(!bodyAnnounced&&p.some((pt,i)=>[11,12,23,24].includes(i)&&visible(pt,.5))){bodyAnnounced=true;speak("Body detected");}
  const usable=sides.filter(m=>m?.usable);
  const metrics={exercise:"crunches",visibility:crunchSides.map(ids=>ids.map(i=>rounded(p[i]?.visibility))),sides:sides.map(m=>m?{a:rounded(m.a),h:rounded(m.h),lying:m.lying,len:rounded(m.len)}:null)};
  if(!usable.length){drawPose(p);poseStatus("Lie side-on, knees bent, shoulder, hip and knee visible");$("angleValue").textContent="—";if(inSession)trackingLoss(now,"crunch_position_unavailable",metrics);return;}
  let m=usable.find(x=>x.ids[0]===sideLock);
  if(m)missingSideAt=0;
  if(!m){
    m=usable.sort((a,b)=>b.score-a.score)[0];
    if(sideLock!==null){
      if(!missingSideAt)missingSideAt=now;
      if(now-missingSideAt<350){drawPose(p,m.ids);if(inSession)trackingLoss(now,"brief_side_occlusion",metrics);return;}
      resetReadiness();diagnosticEvent("side_changed");
    }
  }
  if(lastValidAt&&now-lastValidAt>GAP_MS)resetReadiness();
  sideLock=m.ids[0];lastValidAt=now;lostSince=0;
  drawPose(p,m.ids);
  const hipShift=top?Math.hypot(m.hx-top.hx,m.hy-top.hy)/top.len:0;
  const kneeShift=top?Math.hypot((m.kx-m.hx)-(top.kx-top.hx),(m.ky-m.hy)-(top.ky-top.hy))/top.thigh:0;
  const scaleShift=top?Math.abs(m.len-top.len)/top.len:0;
  const moveMetrics={...metrics,hipShift:rounded(hipShift),kneeShift:rounded(kneeShift),scaleShift:rounded(scaleShift)};
  // Prevent getting up, moving the legs, or sliding from completing a rep.
  if(inSession&&top&&(hipShift>.25||kneeShift>.38||scaleShift>.36)){
    if(!crunchGeometrySince)crunchGeometrySince=now;
    if(now-crunchGeometrySince>=240){resetReadiness();diagnosticEvent("crunch_reference_reset",moveMetrics);}
    diagnosticSample(now,"crunch_geometry_hold",moveMetrics);return;
  }
  crunchGeometrySince=0;
  angleSmooth=angleSmooth===null?m.a:angleSmooth*.25+m.a*.75;
  crunchLiftSmooth=crunchLiftSmooth===null?m.h:crunchLiftSmooth*.25+m.h*.75;
  $("angleValue").textContent=Math.round(angleSmooth)+"°";
  poseStatus(m.lying?"Crunch starting position detected":"Crunch position detected",true);
  if(!inSession)return;
  if(!positionReady){
    if(!m.lying){readySince=0;diagnosticSample(now,"waiting_for_lying",moveMetrics);return;}
    if(!readySince)readySince=now;
    if(now-readySince<300){diagnosticSample(now,"stabilising",moveMetrics);return;}
    positionReady=true;lossAnnounced=false;speak("Crunch position detected. Ready to train");diagnosticEvent("position_ready",{exercise});
  }
  const c={...m,a:angleSmooth,h:crunchLiftSmooth};
  const status=trackCrunch(c,now);
  diagnosticSample(now,status,{...moveMetrics,side:sideLock,angle:rounded(c.a),height:rounded(c.h),top:top?{a:rounded(top.a),h:rounded(top.h)}:null,strictness});
}
function trackCrunch(c,now){
  if(phase==="waiting"){
    if(c.lying){phase="up";top={...c};return "crunch_reference_acquired";}
    return "waiting_for_lying";
  }
  const flex=top.a-c.a,lift=c.h-top.h;
  if(phase==="up"){
    if(flex>=7&&lift>=.075){
      phase="down";downAt=now;bottom={...c};crunchReferenceLocked=true;
      diagnosticEvent("crunch_lift",{flex:rounded(flex),lift:rounded(lift)});return "crunch_lift";
    }
    // Settle the initial lying reference, then lock it for this set.
    if(!crunchReferenceLocked&&c.lying&&Math.abs(flex)<5&&Math.abs(lift)<.05){top.a=top.a*.96+c.a*.04;top.h=top.h*.96+c.h*.04;}
    return "waiting_for_crunch_lift";
  }
  if(!bottom)return "waiting_for_lying";
  if(c.a<bottom.a&&c.h>=bottom.h-.035||c.h>bottom.h&&c.a<=bottom.a+3)bottom={...c};
  const depth=top.a-bottom.a,travel=bottom.h-top.h;
  const minDepth=10+(strictness-1)*2.5,minLift=.10+(strictness-1)*.025;
  // Shoulder lift is an independent corroborating signal. A modest
  // projected angle shortfall is permitted only with extra lift.
  // The strictest settings retain the narrower tolerance.
  const margin=strictness>=9?2:4;
  const deep=travel>=minLift&&(depth>=minDepth||(depth>=minDepth-margin&&travel+1e-9>=minLift+.04));
  const recovery= .68+(strictness-1)*.021;
  const angleReturn=c.a-bottom.a,heightReturn=bottom.h-c.h;
  const nearBase=c.lying&&Math.abs(flex)<=6.8&&Math.abs(lift)<=.074;
  // If both measurements are already near the starting reference, it is
  // a valid return even if one excursion fraction is narrowly short.
  const returned=nearBase||c.lying&&angleReturn>=Math.max(5,depth*recovery)&&heightReturn>=Math.max(.05,travel*recovery)&&(flex<7||lift<.075);
  // A real (but shallow) curl fails only once it returns; a hold or a
  // tracking interruption is not an attempt or a failure.
  if(now-downAt>=170&&(!lastCountAt||now-lastCountAt>=300)&&(deep&&returned||nearBase)){
    if(deep&&returned)addRep();else addFailure("Insufficient crunch lift",{depth:rounded(depth),lift:rounded(travel),minimumDepth:minDepth,minimumLift:minLift});
    phase="up";bottom=null;
    return deep&&returned?"crunch_counted":"crunch_failed";
  }
  return "waiting_for_crunch_return";
}
// Squats use independent leg landmarks and a standing reference. The
// camera sees projected movement; this is not a biomechanical form assessment.
const squatSides=[[11,23,25,27],[12,24,26,28]];
function measureSquatSide(p,ids){
  const [shoulder,hip,knee,ankle]=ids;
  // Head, arms and shoulders are not required. A reliably visible leg is
  // enough, but do not infer an invisible hip, knee or ankle.
  const legIds=[hip,knee,ankle];
  if(!legIds.every(i=>visible(p[i],.38)))return null;
  const hp=point(p[hip]),kp=point(p[knee]),ap=point(p[ankle]);
  const thigh=Math.hypot(hp.x-kp.x,hp.y-kp.y),shin=Math.hypot(kp.x-ap.x,kp.y-ap.y),length=thigh+shin;
  if(length<video.videoWidth*.10||Math.min(thigh,shin)<length*.25)return null;
  const sp=visible(p[shoulder],.38)?point(p[shoulder]):null;
  const torso=sp?Math.hypot(sp.x-hp.x,sp.y-hp.y):0;
  const upperVisible=!!sp&&torso>=video.videoWidth*.035;
  const kneeAngle=angle(hp,kp,ap),height=(ap.y-hp.y)/length;
  // Use the existing torso check when possible. With the upper body cropped,
  // the leg must still reach a standing reference before any squat can count.
  const upright=height>.20&&(!upperVisible||(hp.y-sp.y)/torso>.20);
  return {ids,score:legIds.reduce((n,i)=>n+p[i].visibility,0)/legIds.length+(upperVisible?.01:0),a:kneeAngle,h:height,len:length,ax:ap.x,ay:ap.y,upperVisible,upright,standing:upright&&kneeAngle>=145&&height>=.77};
}
function squatGeometry(m,now){
  if(!top||phase==="waiting"){squatOutlierSince=0;return {status:null,footShift:0,scaleShift:0};}
  const footShift=Math.hypot(m.ax-top.ax,m.ay-top.ay)/top.len;
  const scaleShift=Math.abs(m.len-top.len)/top.len;
  // Some low-angle joint estimates wander during a squat. Tolerate moderate
  // changes in descent/ascent, but require a return to the original stance.
  // Very large changes are ignored before smoothing, not treated as failures.
  const nearStanding=m.a>=top.a-8&&m.h>=top.h-.035;
  const excessive=footShift>.22||scaleShift>.34||(nearStanding&&(footShift>.15||scaleShift>.28));
  if(excessive){
    if(!squatOutlierSince)squatOutlierSince=now;
    if(now-squatOutlierSince>=240){
      diagnosticEvent("squat_reference_reset",{footShift:rounded(footShift),scaleShift:rounded(scaleShift)});
      resetMovement();return {status:"foot_or_scale_changed",footShift,scaleShift};
    }
    return {status:"squat_geometry_hold",footShift,scaleShift};
  }
  squatOutlierSince=0;
  return {status:null,footShift,scaleShift};
}
function onSquatPose(result,now){
  ctx.clearRect(0,0,canvas.width,canvas.height);
  const inSession=session&&!paused&&!countdownUntil;
  if(!result.landmarks?.length){poseStatus("Body not detected");$("angleValue").textContent="—";if(inSession)trackingLoss(now,"no_body");return;}
  const p=result.landmarks[0],sides=squatSides.map(ids=>measureSquatSide(p,ids));
  if(!bodyAnnounced&&p.some((pt,i)=>[11,12,23,24].includes(i)&&visible(pt,.5))){bodyAnnounced=true;speak("Body detected");}
  const usable=sides.filter(m=>m?.upright);
  const metrics={exercise:"squats",visibility:squatSides.map(ids=>ids.map(i=>rounded(p[i]?.visibility))),legs:sides.map(m=>m?{a:rounded(m.a),h:rounded(m.h),standing:m.standing,upperVisible:m.upperVisible,len:rounded(m.len)}:null)};
  if(!usable.length){drawPose(p);poseStatus("Stand side-on with hips, knees and feet visible");$("angleValue").textContent="—";if(inSession)trackingLoss(now,"squat_position_unavailable",metrics);return;}
  let m=usable.find(x=>x.ids[0]===sideLock);
  if(m)missingSideAt=0;
  if(!m){
    m=usable.sort((a,b)=>b.score-a.score)[0];
    if(sideLock!==null){
      if(!missingSideAt)missingSideAt=now;
      if(now-missingSideAt<350){drawPose(p,m.ids);if(inSession)trackingLoss(now,"brief_side_occlusion",metrics);return;}
      resetReadiness();diagnosticEvent("side_changed");
    }
    sideLock=m.ids[0];
  }
  if(lastValidAt&&now-lastValidAt>GAP_MS)resetReadiness();
  sideLock=m.ids[0];lastValidAt=now;lostSince=0;
  drawPose(p,m.ids);
  const geometry=inSession?squatGeometry(m,now):{status:null,footShift:0,scaleShift:0};
  const movementMetrics={...metrics,footShift:rounded(geometry.footShift),scaleShift:rounded(geometry.scaleShift),upperVisible:m.upperVisible};
  if(geometry.status){diagnosticSample(now,geometry.status,movementMetrics);return;}
  angleSmooth=angleSmooth===null?m.a:angleSmooth*.30+m.a*.70;
  squatHeightSmooth=squatHeightSmooth===null?m.h:squatHeightSmooth*.30+m.h*.70;
  $("angleValue").textContent=Math.round(angleSmooth)+"°";
  poseStatus(m.standing?"Standing position detected":"Squat position detected",true);
  if(!inSession)return;
  if(!positionReady){
    if(!m.standing){readySince=0;diagnosticSample(now,"waiting_for_standing",metrics);return;}
    if(!readySince)readySince=now;
    if(now-readySince<300){diagnosticSample(now,"stabilising",metrics);return;}
    positionReady=true;lossAnnounced=false;speak(mode==="auto"?"Squats detected. Ready to train":"Standing position detected. Ready to train");diagnosticEvent("position_ready",{exercise});
  }
  const current={a:angleSmooth,h:squatHeightSmooth,ax:m.ax,ay:m.ay,len:m.len,standing:m.standing};
  const status=trackSquat(current,now);
  diagnosticSample(now,status,{...movementMetrics,side:sideLock,angle:rounded(current.a),height:rounded(current.h),top:top?{a:rounded(top.a),h:rounded(top.h)}:null,strictness});
}
function trackSquat(c,now){
  if(phase==="waiting"){
    if(c.standing){phase="up";top={...c};return "standing_reference";}
    return "waiting_for_standing";
  }
  if(!top){resetMovement();return "waiting_for_standing";}
  const flex=top.a-c.a,drop=top.h-c.h;
  if(phase==="up"){
    if(flex>=12&&drop>=.025||flex>=20&&drop>=.014){
      phase="down";downAt=now;bottom={...c};squatPeak=null;
      diagnosticEvent("down",{exercise,flex:rounded(flex),drop:rounded(drop)});return "squat_descent";
    }
    if(c.standing){top.a=Math.max(c.a,top.a-.12);top.h=Math.max(c.h,top.h-.001);}
    return "waiting_for_descent";
  }
  if(phase!=="down"||!bottom)return "waiting_for_standing";
  const newLow=c.a<bottom.a-3||c.h<bottom.h-.018;
  const rise=c.a-bottom.a,lift=c.h-bottom.h;
  if(rise>=9&&lift>=.018){
    // A coherent upper peak, rather than a single noisy intermediate point.
    if(!squatPeak||c.a>squatPeak.a+2&&c.h>=squatPeak.h-.008||c.h>squatPeak.h+.01&&c.a>=squatPeak.a-2)squatPeak={...c,ms:now};
  }
  const range=top.a-bottom.a,depth=top.h-bottom.h;
  const angleNeeded=20+(strictness-1)*7,depthNeeded=.035+(strictness-1)*.018;
  // Allow a few degrees of projection error only when independent hip
  // travel clearly corroborates the depth. Keep shallow attempts rejected.
  const angleMargin=strictness>=9?2:3;
  const deep=depth>=depthNeeded&&(range>=angleNeeded||(range>=angleNeeded-angleMargin&&depth>=depthNeeded+.025));
  // Completion relative to the user's own standing angle, not a forced
  // absolute lockout. Require both knee and hip recovery.
  const tolerance=12-(strictness-1)*.7;
  const sameStanceAt=x=>Math.hypot(x.ax-top.ax,x.ay-top.ay)<=top.len*.15&&Math.abs(x.len-top.len)<=top.len*.28;
  const sameStance=sameStanceAt(c);
  const meetsReturn=x=>{
    const r=x.a-bottom.a,l=x.h-bottom.h;
    const normal=x.a>=top.a-tolerance&&x.h>=top.h-(.042-(strictness-1)*.002);
    const corroborated=x.a>=top.a-tolerance-(strictness>=9?2:4)&&x.h>=top.h-(.024-(strictness-1)*.001);
    return sameStanceAt(x)&&(normal||corroborated)&&r>=10&&l>=.018&&r>=range*.72&&l>=depth*.70;
  };
  const returned=meetsReturn(c);
  const peakRise=squatPeak?squatPeak.a-bottom.a:0,peakLift=squatPeak?squatPeak.h-bottom.h:0;
  // A tiny rebound around the bottom of a squat is not a completed attempt.
  // Wait for substantial recovery in both signals and a real new descent.
  const meaningfulPeak=squatPeak&&peakRise>=Math.max(18,range*.65)&&peakLift>=Math.max(.04,depth*.65);
  const reversed=sameStance&&meaningfulPeak&&sameStanceAt(squatPeak)&&now-squatPeak.ms>=90&&squatPeak.a-c.a>=12&&squatPeak.h-c.h>=.025;
  if(now-downAt>=220&&(!lastCountAt||now-lastCountAt>=350)&&(returned||reversed)){
    const pass=deep&&(returned||(reversed&&meetsReturn(squatPeak)));
    const detail={exercise,strictness,range:rounded(range),depth:rounded(depth),rise:rounded(rise),lift:rounded(lift),angleNeeded:rounded(angleNeeded),depthNeeded:rounded(depthNeeded),angleMargin,peakRise:rounded(peakRise),peakLift:rounded(peakLift),method:returned?"standing_return":"reversal"};
    if(pass){diagnosticEvent("cycle_completed",detail);addRep();}
    else addFailure(deep?"insufficient return":"insufficient depth",detail);
    const previous=reversed&&!returned?squatPeak:c;
    phase="up";top={...previous};bottom=null;squatPeak=null;
    if(reversed&&!returned&&top.a-c.a>=12&&top.h-c.h>=.025){
      phase="down";downAt=now;bottom={...c};
      diagnosticEvent("down",{exercise,reason:"after_turning_point"});
    }
    return pass?"rep_counted":"failed_rep";
  }
  if(newLow){bottom.a=Math.min(bottom.a,c.a);bottom.h=Math.min(bottom.h,c.h);squatPeak=null;}
  return "waiting_for_squat_return";
}
// Real report showed successive upward peaks below the original top baseline.
 // Recover a substantial fraction of each local excursion rather than requiring
 // exact return to the initial projected angle. Strong or corroborated signals
 // complete a cycle promptly; a credible turning point can also close a cycle.
function trackCycle(current,now){
  const finite=(x)=>Number.isFinite(x);
  const delta=(a,b)=>finite(a)&&finite(b)?a-b:0;
  const max=(a,b)=>finite(a)?finite(b)?Math.max(a,b):a:b;
  const min=(a,b)=>finite(a)?finite(b)?Math.min(a,b):a:b;
  const looksExtended=current.a>=125||(finite(current.w)&&current.w>=130);
  if(phase==="waiting"){
    if(looksExtended){phase="up";top={...current};return "top_acquired";}
    return "waiting_for_extension";
  }
  if(phase==="up"){
    const flex2=delta(top.a,current.a),flex3=delta(top.w,current.w),drop=delta(top.h,current.h);
    if((flex2>=17||flex3>=17)||(drop>=.065&&(flex2>=10||flex3>=10))){
      phase="down";downAt=now;bottom={...current};returnPeak=null;
      diagnosticEvent("down",{side:sideLock,flex2:rounded(flex2),flex3:rounded(flex3),drop:rounded(drop)});
      return "down_detected";
    }
    // Update the recent top, not an indefinite historical maximum.
    top.a=Math.max(current.a,top.a-.25);top.w=finite(current.w)?finite(top.w)?Math.max(current.w,top.w-.25):current.w:null;top.h=Math.max(current.h,top.h-.004);
    return "waiting_for_descent";
  }
  if(phase!=="down"||!bottom)return "waiting_for_extension";
  const newLow=(delta(bottom.a,current.a)>5||delta(bottom.w,current.w)>5||delta(bottom.h,current.h)>.035);
  if(newLow&&!returnPeak){
    bottom.a=min(bottom.a,current.a);bottom.w=min(bottom.w,current.w);bottom.h=min(bottom.h,current.h);
  }
  const range2=delta(top.a,bottom.a),range3=delta(top.w,bottom.w),rangeH=delta(top.h,bottom.h);
  const rise2=delta(current.a,bottom.a),rise3=delta(current.w,bottom.w),riseH=delta(current.h,bottom.h);
  const ratio=(rise,range)=>range>0?rise/range:0;
  const good2=range2>=23&&rise2>=18&&ratio(rise2,range2)>=.67&&current.a>=105;
  const good3=range3>=25&&rise3>=19&&ratio(rise3,range3)>=.67&&current.w>=110;
  const goodH=rangeH>=.16&&riseH>=.13&&ratio(riseH,rangeH)>=.62;
  const strong2=range2>=32&&rise2>=25&&ratio(rise2,range2)>=.72&&current.a>=110;
  const strong3=range3>=32&&rise3>=25&&ratio(rise3,range3)>=.72&&current.w>=115;
  const credible=(good2&&good3)||(goodH&&(good2||good3))||strong2||strong3;
  // Detect attempts independently of the user's acceptance threshold. The
  // loose end stays close to v0.4; higher levels demand more measured travel.
  const level=strictness;
  const depthAngle=level===1?18:level===2?23:23+(level-2)*4.8;
  const depthHeight=level===1?.12:level===2?.16:.16+(level-2)*.027;
  const recovery=level===1?.60:level===2?.67:.67+(level-2)*.033;
  const extension=level<=2?105:105+(level-2)*5;
  const deep=range2>=depthAngle||range3>=depthAngle||
    (rangeH>=depthHeight&&Math.max(range2,range3)>=depthAngle*.60);
  const returned=(range2>=depthAngle*.60&&ratio(rise2,range2)>=recovery&&current.a>=extension)||
    (range3>=depthAngle*.60&&ratio(rise3,range3)>=recovery&&current.w>=extension)||
    (rangeH>=depthHeight&&ratio(riseH,rangeH)>=recovery&&(current.a>=extension||current.w>=extension));
  const partial=rise2>=9||rise3>=9||(riseH>=.045&&Math.max(rise2,rise3)>=5);
  if(partial){
    if(!returnPeak)returnPeak={...current,ms:now};
    else if((delta(current.a,returnPeak.a)>2||delta(current.w,returnPeak.w)>2||delta(current.h,returnPeak.h)>.025)&&
      !(delta(returnPeak.a,current.a)>10||delta(returnPeak.w,current.w)>10)){
      returnPeak={...current,ms:now};
    }
  }
  let reversal=false,legacyReversal=false;
  if(returnPeak){
    const peak2=delta(returnPeak.a,bottom.a),peak3=delta(returnPeak.w,bottom.w),peakH=delta(returnPeak.h,bottom.h);
    const turned=now-returnPeak.ms>=70&&((delta(returnPeak.a,current.a)>=10&&delta(returnPeak.h,current.h)>=.025)||delta(returnPeak.a,current.a)>=16||delta(returnPeak.w,current.w)>=16);
    reversal=turned&&(peak2>=12||peak3>=12||(peakH>=.065&&Math.max(peak2,peak3)>=8));
    legacyReversal=turned&&(peak2>=27||peak3>=27)&&(peakH>=.10||peak2>=35||peak3>=35);
  }
  const peak=reversal?returnPeak:current;
  const peakReturned=(range2>=depthAngle*.60&&ratio(delta(peak.a,bottom.a),range2)>=recovery&&peak.a>=extension)||
    (range3>=depthAngle*.60&&ratio(delta(peak.w,bottom.w),range3)>=recovery&&peak.w>=extension)||
    (rangeH>=depthHeight&&ratio(delta(peak.h,bottom.h),rangeH)>=recovery&&(peak.a>=extension||peak.w>=extension));
  const accepted=level===1?(deep&&(returned||peakReturned)||credible||legacyReversal):
    level===2?(credible||legacyReversal):deep&&(returned|| (reversal&&peakReturned));
  // Shallow attempts are rejected only after returning near their top, or
  // after a confirmed upward peak and next descent. Never fail on pose loss.
  const nearTop=(range2>=17&&rise2>=12&&ratio(rise2,range2)>=.88)||
    (range3>=17&&rise3>=12&&ratio(rise3,range3)>=.88)||
    (rangeH>=.065&&riseH>=.05&&ratio(riseH,rangeH)>=.90&&Math.max(rise2,rise3)>=8);
  const shallow=!deep;
  const rejected=(level>2&&shallow&&nearTop)||reversal||
    (level<=2&&nearTop&&!accepted&&now-downAt>=300);
  if(now-downAt>=180&&(!lastCountAt||now-lastCountAt>=300)&&(accepted||rejected)){
    const previousPeak=reversal?returnPeak:current;
    // Above level 2, avoid prematurely rejecting legitimate deep push-ups
    // while the user is still rising; reversal is required for incomplete extension.
    const reason=shallow?"insufficient depth":"insufficient extension";
    const metrics={method:reversal?"turning_point":"return",range2:rounded(range2),range3:rounded(range3),rangeH:rounded(rangeH),rise2:rounded(rise2),rise3:rounded(rise3),riseH:rounded(riseH),delaySinceDownMs:now-downAt,strictness:level};
    if(accepted){diagnosticEvent("cycle_completed",metrics);addRep();}
    else addFailure(reason,metrics);
    phase="up";top={a:previousPeak.a,w:previousPeak.w,h:previousPeak.h};bottom=null;returnPeak=null;
    if(reversal&&(delta(top.a,current.a)>=17||delta(top.w,current.w)>=17||(delta(top.h,current.h)>=.065&&(delta(top.a,current.a)>=10||delta(top.w,current.w)>=10)))){
      phase="down";downAt=now;bottom={...current};diagnosticEvent("down",{side:sideLock,reason:"after_turning_point"});
    }
    return accepted?"rep_counted":"failed_rep";
  }
  // Only resume tracking the trough if the return was not a substantial
  // partial cycle. This avoids getting stranded at a low initial peak.
  if(newLow){bottom.a=min(bottom.a,current.a);bottom.w=min(bottom.w,current.w);bottom.h=min(bottom.h,current.h);returnPeak=null;}
  return "waiting_for_return";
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
// Camera controls are independent of the rep algorithms. Native sensor
// framing is a request only: browsers can return a different aspect ratio.
const CAMERA_PREF_KEY="dojoTrackerCameraPrefsV1";
let cameraPrefs={format:"full",source:"front",wide:true,voice:true};
let cameraDevices=[],cameraSetup=null,cameraPreview=[],framingCode="",framingSince=0,lastFramingVoice=0,spokenFraming="";
function loadCameraPrefs(){
  try{const saved=JSON.parse(localStorage.getItem(CAMERA_PREF_KEY)||"{}");
    if(["full","portrait","legacy"].includes(saved.format))cameraPrefs.format=saved.format;
    if(["front","rear"].includes(saved.source))cameraPrefs.source=saved.source;
    if(typeof saved.wide==="boolean")cameraPrefs.wide=saved.wide;
    if(typeof saved.voice==="boolean")cameraPrefs.voice=saved.voice;
  }catch(e){}
  $("cameraFormat").value=cameraPrefs.format;$("cameraSource").value=cameraPrefs.source;
  $("preferWide").checked=cameraPrefs.wide;$("positionAudio").checked=cameraPrefs.voice;
}
function saveCameraPrefs(){
  if(!stream&&!starting){
    cameraPrefs.format=$("cameraFormat").value;
    cameraPrefs.source=$("cameraSource").value;
    cameraPrefs.wide=$("preferWide").checked;
  }
  cameraPrefs.voice=$("positionAudio").checked;
  const stored={...cameraPrefs,source:cameraPrefs.source==="rear"?"rear":"front"};
  try{localStorage.setItem(CAMERA_PREF_KEY,JSON.stringify(stored));}catch(e){}
}
function lockCameraSettings(locked){
  for(const id of ["cameraFormat","cameraSource","preferWide"])$(id).disabled=locked;
}
function cameraConstraints(supported={}){
  const source=cameraPrefs.source;
  const selected=source.startsWith("device:")?cameraDevices[Number(source.slice(7))]:null;
  const constraints=selected?{deviceId:{exact:selected.deviceId}}:{facingMode:{ideal:source==="rear"?"environment":"user"}};
  if(cameraPrefs.format==="legacy")return {...constraints,width:{ideal:720},height:{ideal:1280}};
  const full=cameraPrefs.format==="full";
  const requested={...constraints,width:{ideal:full?960:720},height:{ideal:1280},aspectRatio:{ideal:full?.75:9/16}};
  if(supported.resizeMode)requested.resizeMode={ideal:"none"};
  return requested;
}
async function acquireCamera(){
  const media=navigator.mediaDevices;
  const requested=cameraConstraints(media.getSupportedConstraints?.()||{});
  let fallback=false,newStream;
  try{newStream=await media.getUserMedia({video:requested,audio:false});}
  catch(e){
    // Don't retry denied permissions, missing devices or hardware failures.
    if(!["OverconstrainedError","TypeError"].includes(e.name))throw e;
    const selection=requested.deviceId?{deviceId:requested.deviceId}:{facingMode:requested.facingMode};
    fallback=true;newStream=await media.getUserMedia({video:{...selection,width:{ideal:720},height:{ideal:1280}},audio:false});
  }
  const track=newStream.getVideoTracks()[0];
  // Assign first so failures in optional capability calls never leak a camera.
  stream=newStream;
  let caps={},before={},wideResult="not supported";
  try{caps=track.getCapabilities?.()||{};before=track.getSettings?.()||{};}catch(e){}
  if(cameraPrefs.format==="legacy")wideResult="original mode";
  else if(!cameraPrefs.wide)wideResult="off";
  else if(Number.isFinite(caps.zoom?.min)&&typeof track.applyConstraints==="function"){
    try{
      if(!Number.isFinite(before.zoom)||before.zoom>caps.zoom.min+.001)await track.applyConstraints({advanced:[{zoom:caps.zoom.min}]});
      const actual=track.getSettings?.().zoom;
      wideResult=Number.isFinite(actual)&&Math.abs(actual-caps.zoom.min)<.01?"minimum zoom requested and reported":"minimum zoom requested; actual unknown";
    }catch(e){wideResult="zoom request unavailable";}
  }
  cameraSetup={format:cameraPrefs.format,source:cameraPrefs.source.startsWith("device:")?"listed camera":cameraPrefs.source,fallback,requested:{width:requested.width?.ideal,height:requested.height?.ideal,aspectRatio:requested.aspectRatio?.ideal,resizeMode:requested.resizeMode?.ideal},wideResult,zoomRange:Number.isFinite(caps.zoom?.min)?{min:caps.zoom.min,max:caps.zoom.max}:null};
  return newStream;
}
async function refreshCameraDevices(){
  try{
    const devices=(await navigator.mediaDevices.enumerateDevices()).filter(d=>d.kind==="videoinput"&&d.deviceId&&d.label);
    // Only show camera names supplied by the browser; never send names or IDs in reports.
    const old=cameraPrefs.source.startsWith("device:")?cameraDevices[Number(cameraPrefs.source.slice(7))]?.deviceId:null;
    cameraDevices=devices;
    const list=$("cameraSource");
    while(list.options.length>2)list.remove(2);
    devices.forEach((d,i)=>{const option=document.createElement("option");option.value="device:"+i;option.textContent=d.label;list.appendChild(option);});
    if(old){const i=devices.findIndex(d=>d.deviceId===old);cameraPrefs.source=i>=0?"device:"+i:"front";}
    list.value=cameraPrefs.source;
  }catch(e){}
}
function cameraMetadata(){
  let selected={};try{selected=stream?.getVideoTracks?.()[0]?.getSettings?.()||{};}catch(e){}
  const properties=["width","height","aspectRatio","frameRate","facingMode","resizeMode","zoom"];
  const actual=Object.fromEntries(properties.filter(k=>["number","string"].includes(typeof selected[k])).map(k=>[k,selected[k]]));
  return {width:video.videoWidth,height:video.videoHeight,screenOrientation:typeof matchMedia==="function"?(matchMedia("(orientation: portrait)").matches?"portrait":"landscape"):"unknown",...cameraSetup,actual,preview:cameraPreview.slice(-20)};
}
function updateCameraDetails(){
  const info=cameraMetadata(),ratio=info.width&&info.height?info.width+"/"+info.height:"";
  if(!ratio)return;
  const format=info.width>info.height?"landscape":info.width<info.height?"portrait":"square";
  $("cameraSummary").textContent="· "+info.width+" × "+info.height;
  const msg="Actual feed: "+info.width+" × "+info.height+" ("+format+"). "+(info.fallback?"Compatibility fallback. ":"")+
    (Number.isFinite(info.actual.zoom)?"Zoom "+info.actual.zoom+"×. ":"")+
    (info.wideResult?"Wide view: "+info.wideResult+".":"");
  $("cameraDetails").textContent=msg;
  const rear=info.actual.facingMode==="environment"||(!info.actual.facingMode&&cameraPrefs.source==="rear");
  video.parentElement?.classList.toggle("rear",rear);
}
function resetFraming(){
  cameraPreview=[];framingCode="";framingSince=0;lastFramingVoice=0;spokenFraming="";
  $("framingStatus").hidden=true;
}
function classifyFraming(result){
  const p=result.landmarks?.[0];
  if(!p)return {code:"no_body",text:"Move into the camera view."};
  if(mode==="auto"){const c=classifyAutoPose(result);return c.start?{code:"ready",text:exerciseName(c.start)+" position in view."}:{code:"auto_wait",text:"Keep the joints for your exercise in view, side on."};}
  const inFrame=i=>visible(p[i],.38);
  const nearEdge=i=>p[i]&&(p[i].x<.025||p[i].x>.975||p[i].y<.025||p[i].y>.975);
  if(exercise==="crunches"){
    const candidates=crunchSides.map(ids=>measureCrunchSide(p,ids)).filter(Boolean);
    if(candidates.some(m=>m.lying&&!m.ids.some(nearEdge)))return {code:"ready",text:"Crunch position in view. Ready to start session."};
    if(candidates.some(m=>m.lying))return {code:"near_edge",text:"Keep one shoulder, hip and knee away from the edge of the frame."};
    return {code:"crunch_wait",text:"Lie on your back, knees bent, side on to the camera."};
  }
  // Squats need one reliable leg only. Never ask the user to move back
  // just because the head or shoulders are outside the picture.
  if(exercise==="squats"){
    const candidates=squatSides.filter(ids=>ids.slice(1).every(inFrame)).map(ids=>measureSquatSide(p,ids)).filter(Boolean);
    const measured=candidates.filter(m=>m.standing&&!m.ids.slice(1).some(nearEdge)).sort((a,b)=>b.score-a.score)[0];
    if(measured)return {code:"ready",text:"Legs in view. Ready to start session."};
    const legs=candidates.sort((a,b)=>b.score-a.score)[0]?.ids;
    if(![27,28].some(inFrame))return {code:"feet_missing",text:"Keep an ankle in view. Check the bottom of the frame."};
    if(!legs)return {code:"legs_missing",text:"Keep one hip, knee and ankle in view, side on."};
    if(legs.slice(1).some(nearEdge))return {code:"near_edge",text:"Leg near the edge of the frame. Adjust your position slightly."};
    return {code:"stand",text:"Stand side on to the camera."};
  }
  // Push-up camera positioning can be judged after the user gets down.
  const side=sideIds.find(ids=>measureSide(p,null,ids)?.horizontal);
  if(side&&[side[0],side[2],side[3]].every(i=>!nearEdge(i)))return {code:"ready",text:"Push-up position in view."};
  if(side)return {code:"near_edge",text:"Body near the edge of the frame. Check your position."};
  return {code:"pushup_wait",text:"Get into push-up position to check framing."};
}
function guideFraming(result,now=Date.now()){
  if(session||!stream)return; // Never interrupt an active session or countdown.
  const status=classifyFraming(result);
  if(status.code!==framingCode){framingCode=status.code;framingSince=now;return;}
  if(now-framingSince<900)return;
  const el=$("framingStatus");el.hidden=false;el.textContent=status.text;
  el.classList.toggle("warn",status.code!=="ready");
  if(cameraPreview.at(-1)?.code!==status.code){
    cameraPreview.push({code:status.code});if(cameraPreview.length>20)cameraPreview.shift();
  }
  if(!$("positionAudio").checked||status.code===spokenFraming||now-lastFramingVoice<6500||speechActive||feedbackQueue.length)return;
  if(status.code==="no_body"&&now-framingSince<3500)return;
  if(status.code==="pushup_wait"||status.code==="crunch_wait"||status.code==="auto_wait")return; // No repeated request while user is standing.
  spokenFraming=status.code;lastFramingVoice=now;speak(status.text);
}
loadCameraPrefs();
for(const id of ["cameraFormat","cameraSource","preferWide","positionAudio"])$(id).addEventListener("change",saveCameraPrefs);
let cameraStartEpoch=0;
async function startCamera(automatic=false){
  if(starting||stream||document.hidden||visiblePage!=="workout")return;
  const epoch=++cameraStartEpoch;
  const cancelled=()=>epoch!==cameraStartEpoch||document.hidden||visiblePage!=="workout";
  saveCameraPrefs();starting=true; $("settingsNav").disabled=true;$("cameraButton").disabled=true;lockCameraSettings(true);resetFraming();
  // Speak from this direct tap to initialise audio on browsers that require interaction.
  speak("Starting camera");
  try{
    setStatus("Starting camera","Allow camera access");
    const acquired=await acquireCamera();
    if(cancelled()){acquired.getTracks().forEach(t=>t.stop());return;}
    stream=acquired;
    video.srcObject=stream; await video.play();updateCameraDetails();await refreshCameraDevices();
    $("videoMessage").hidden=true; bodyAnnounced=false; resetReadiness(); lastVideoTime=-1;
    setStatus("Camera on","Loading pose model…");
    await loadPose();
    if(cancelled()){if(stream)stopCamera();return;}
    $("cameraButton").textContent="Stop camera";
    $("sessionButton").disabled=false; setStatus("Camera on","Waiting for body");
    lastFrameAt=0;
    detectLoop();
  }catch(e){
    const wasCancelled=cancelled();
    console.error(e); stopCamera();
    if(!wasCancelled){
      poseStatus(automatic?"Automatic camera unavailable — tap Start camera":"Camera/model unavailable");
      if(!automatic)alert("Could not start camera tracking. Check camera permissions, internet and HTTPS. Details: "+e.message);
    }
  }finally{starting=false;$("cameraButton").disabled=false;$("settingsNav").disabled=!!session;
    if(stream&&!cancelled()){senseiManualStop=false;senseiBlocked=false;scheduleSensei(700);}else if(!stream)refreshSenseiBar();
  }
}
function detectLoop(){
  if(!stream) return;
  const now=performance.now();
  if(video.readyState>=2 && video.videoWidth && video.currentTime!==lastVideoTime && now-lastFrameAt>=50 && landmarker){
    lastVideoTime=video.currentTime;lastFrameAt=now;
    if(canvas.width!==video.videoWidth||canvas.height!==video.videoHeight){canvas.width=video.videoWidth;canvas.height=video.videoHeight;updateCameraDetails();resetReadiness();}
    try{const result=landmarker.detectForVideo(video,now);onPose(result);guideFraming(result);}
    catch(e){console.error(e);poseStatus("Tracking error — restart camera");resetMovement();if(session&&!paused)togglePause();return;}
  }
  raf=requestAnimationFrame(detectLoop);
}
function stopCamera(){
  cameraStartEpoch++;stopSensei();clearSenseiDiagnostics();
  if(session) finishSession();
  cancelAnimationFrame(raf); if(stream) stream.getTracks().forEach(t=>t.stop());
  stream=null;lockCameraSettings(false);$("framingStatus").hidden=true; video.srcObject=null; ctx.clearRect(0,0,canvas.width,canvas.height);
  $("videoMessage").hidden=false; $("cameraButton").textContent="Start camera";
  $("sessionButton").disabled=true; setStatus("Camera off","Waiting for camera");resetMovement();refreshSenseiBar();
}
function togglePause(){
  if(!session)return;
  paused=!paused;clearPendingCounts("pause_changed");resetReadiness();if(mode==="auto"){resetAuto();}lastRepAt=Date.now();countdownUntil=0;diagnosticEvent(paused?"paused":"resumed");
  $("pauseButton").textContent=paused?"Resume":"Pause";
  $("activityState").textContent=paused?"Paused":mode==="auto"?"Session active — choose your position":"Session active — begin "+exerciseName().toLowerCase();
  $("restValue").textContent=paused?"Paused":"Waiting";
  speak(paused?"Session paused":"Session resumed");
}
let visiblePage="workout";
function showPage(page){
  if(page!=="settings"&&page!=="workout")return;
  if(page==="settings"&&(session||starting))return; // Don't hide live controls in a session.
  if(page==="settings"&&stream)stopCamera(); // iOS may suspend a hidden preview; stop it intentionally.
  stopSensei();clearSenseiDiagnostics();
  visiblePage=page;
  $("workoutPage").hidden=page!=="workout";$("settingsPage").hidden=page!=="settings";
  $("settingsNav").hidden=page==="settings";
  if(page==="settings"){refreshSenseiBar();renderHistory();}
  else if(autoCameraEnabled&&!stream&&!starting)startCamera(true);
  else {refreshSenseiBar();startSensei();}
  if(typeof window.scrollTo==="function")window.scrollTo(0,0);
  const next=page==="settings"?$("workoutNav"):$("settingsNav");
  next.focus?.({preventScroll:true});
}
function numberOrZero(value){const n=Number(value);return Number.isFinite(n)&&n>=0?n:0;}
function durationText(start,end){
  const ms=Date.parse(end)-Date.parse(start);
  if(!Number.isFinite(ms)||ms<0)return "—";
  const seconds=Math.round(ms/1000),h=Math.floor(seconds/3600),m=Math.floor(seconds/60)%60,sec=seconds%60;
  return (h?h+"h ":"")+m+"m "+String(sec).padStart(2,"0")+"s";
}
function reportExercise(set,record){
  const value=set.exercise??record.exercise??"pushups";
  return EXERCISES.includes(value)?value:null;
}
function sessionReportMarkup(record){
  const rows=Array.isArray(record.sets)?record.sets:[];
  const grouped=new Map();
  const details=rows.map((set,i)=>{
    const key=reportExercise(set,record),name=key?exerciseName(key):"Unclassified";
    if(!grouped.has(name))grouped.set(name,{sets:0,reps:0,failed:0,known:true});
    const g=grouped.get(name);g.sets++;g.reps+=numberOrZero(set.reps);
    if(Number.isFinite(set.failed))g.failed+=numberOrZero(set.failed);else g.known=false;
    return `<tr><td>${i+1}</td><td>${name}</td><td>${numberOrZero(set.reps)}</td><td>${Number.isFinite(set.failed)?numberOrZero(set.failed):"—"}</td></tr>`;
  }).join("");
  // Preserve the older stored totals even if records have incomplete set data.
  const total=Number.isFinite(record.totalReps)?numberOrZero(record.totalReps):[...grouped.values()].reduce((n,g)=>n+g.reps,0);
  const count=Number.isFinite(record.totalSets)?numberOrZero(record.totalSets):rows.length;
  const failed=Number.isFinite(record.totalFailed)?numberOrZero(record.totalFailed):null;
  const summary=[...grouped.entries()].map(([name,g])=>`<tr><td>${name}</td><td>${g.sets}</td><td>${g.reps}</td><td>${g.known?g.failed:"—"}</td></tr>`).join("");
  return `<p class="report-meta">${new Date(record.start).toLocaleString()} · Session duration ${durationText(record.start,record.end)} (includes rest)</p>
  <div class="report-total"><div><strong>${total}</strong><span>Reps</span></div><div><strong>${count}</strong><span>Sets</span></div><div><strong>${failed??"—"}</strong><span>Failed</span></div></div>
  ${rows.length?`<table class="report-table" aria-label="Exercise summary"><thead><tr><th scope="col">Exercise</th><th scope="col">Sets</th><th scope="col">Reps</th><th scope="col">Failed</th></tr></thead><tbody>${summary}</tbody></table>
  <details class="report-sets"><summary>Set-by-set breakdown</summary><table class="report-table" aria-label="Sets in workout order"><thead><tr><th scope="col">Set</th><th scope="col">Exercise</th><th scope="col">Reps</th><th scope="col">Failed</th></tr></thead><tbody>${details}</tbody></table></details>`:"<p class='hint'>No completed sets recorded.</p>"}
  ${(failed===null||[...grouped.values()].some(g=>!g.known))?"<p class='hint'>— means older records did not include failure counts.</p>":""}`;
}
function showSessionReport(record){
  $("sessionReportBody").innerHTML=sessionReportMarkup(record);
  $("sessionReport").hidden=false;
}
function startSession(){
  if(!stream || session || starting || !landmarker) return;
  $("sessionReport").hidden=true;$("settingsNav").disabled=true;
  if(mode==="auto"){refreshAutoLevels();resetAuto();exerciseTotals=emptyExerciseTotals();lockAutoLevels(true);$("angleLabel").textContent="Joint angle";$("angleValue").textContent="—";}
  session={start:new Date().toISOString(),sets:[],strictness:mode==="auto"?null:strictness,exercise:mode,...(mode==="auto"?{strictnessByExercise:{...autoLevels}}:{})}; total=0;failedTotal=0; $("strictness").disabled=true;$("exerciseSelect").disabled=true;sets=0;reps=0;activeSet=null;paused=false;resetReadiness();lastCountAt=0;lastRepAt=Date.now();
  $("framingStatus").hidden=true;countdownUntil=Date.now()+5000;countdownSpoken=5;lastSampleAt=0;
  report=$("recordDiagnostics").checked?{version:VERSION,exercise:mode,strictness:mode==="auto"?null:strictness,...(mode==="auto"?{strictnessByExercise:{...autoLevels}}:{}),announceFailures:$("announceFailures").checked,startedAt:Date.now(),camera:cameraMetadata(),samples:[],events:[],truncated:false}:null;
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
  const completed={...session,end:new Date().toISOString(),totalReps:total,totalSets:sets,totalFailed:failedTotal,...(mode==="auto"?{exerciseTotals:JSON.parse(JSON.stringify(exerciseTotals))}:{})};
  if(completed.totalReps>0||completed.totalFailed>0){
    const all=JSON.parse(localStorage.getItem(STORAGE_KEY)||"[]");all.unshift(completed);
    localStorage.setItem(STORAGE_KEY,JSON.stringify(all.slice(0,200)));
  }
  speak("Session finished. "+total+" repetitions"+(failedTotal?", "+failedTotal+" failed":""),"priority");
  if(report){diagnosticEvent("session_finished",{total,sets,failedTotal});report.failedTotal=failedTotal;report.finishedAt=Date.now();report.total=total;report.sets=sets;if(mode==="auto")report.exerciseTotals=JSON.parse(JSON.stringify(exerciseTotals));lastReport=report;report=null;
    try{localStorage.setItem(DIAG_KEY,JSON.stringify(lastReport));}catch(e){console.warn("Could not retain test report",e);}
    updateReportStatus();}
  session=null;lockAutoLevels(false);if(mode==="auto")resetAuto(); $("strictness").disabled=false;$("exerciseSelect").disabled=false; paused=false; $("pauseButton").disabled=true;$("pauseButton").textContent="Pause";$("cameraButton").disabled=false; $("sessionButton").disabled=!stream;$("finishSessionButton").disabled=true;$("finishSetButton").disabled=true;
  $("activityState").textContent="Session finished";
  lastFinishedForSensei=completed;
  $("settingsNav").disabled=false;showSessionReport(completed);renderHistory();
}
function updateReportStatus(){
  $("exportDiagnostics").disabled=!lastReport;
  $("diagnosticStatus").textContent=lastReport?"Latest "+exerciseName(lastReport.exercise??"pushups").toLowerCase()+" test: "+lastReport.total+" counted, "+(lastReport.failedTotal??0)+" failed, "+lastReport.samples.length+" samples. Ready to export.":"Start a session to record a test report.";
}
async function exportReport(){
  if(!lastReport)return;
  const file=new File([JSON.stringify(lastReport,null,2)],"dojo-tracker-test-v074.json",{type:"application/json"});
  try{if(navigator.canShare?.({files:[file]})){await navigator.share({files:[file],title:"Dojo Tracker test report"});return;}}catch(e){if(e.name==="AbortError")return;}
  const url=URL.createObjectURL(file),a=document.createElement("a");a.href=url;a.download=file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function renderHistory(){
  const all=JSON.parse(localStorage.getItem(STORAGE_KEY)||"[]"),host=$("history");
  if(!all.length){host.className="history-empty";host.textContent="Your completed sessions will appear here.";return;}
  host.className="";
  // Show all retained sessions (up to 200), newest first. Open any one for
  // grouped totals and the original chronological sets.
  host.innerHTML=all.map(record=>`<details class="history-entry"><summary>${new Date(record.start).toLocaleString()} · ${exerciseName(record.exercise??"pushups")}<span>${numberOrZero(record.totalReps)} reps · ${numberOrZero(record.totalSets)} sets${Number.isFinite(record.totalFailed)?" · "+numberOrZero(record.totalFailed)+" failed":""}</span></summary><div class="report-body">${sessionReportMarkup(record)}</div></details>`).join("");
}
function exportCSV(){
  const all=JSON.parse(localStorage.getItem(STORAGE_KEY)||"[]");
  const rows=[["Session start","Session end","Set","Reps","Set start","Set end","Failed reps","Strictness","Exercise"]];
  all.forEach(s=>s.sets.forEach((set,i)=>rows.push([s.start,s.end,i+1,set.reps,set.start,set.end,set.failed??"",set.strictness??"",exerciseName(set.exercise??s.exercise??"pushups")])));
  const csv=rows.map(r=>r.map(v=>`"${String(v??"").replaceAll('"','""')}"`).join(",")).join("\r\n");
  const blob=new Blob([csv],{type:"text/csv"}),url=URL.createObjectURL(blob),a=document.createElement("a");
  a.href=url;a.download="dojo-tracker-training.csv";a.click();URL.revokeObjectURL(url);
}
function setStrictness(value){
  if(session||mode==="auto")return;
  const n=Number(value);if(Number.isInteger(n)&&n>=1&&n<=10)strictness=n;
  $("strictness").value=String(strictness);$("strictnessValue").textContent=strictness;
  $("strictnessSummary").textContent=strictness+"/10";
  $("strictnessHint").textContent=exercise==="crunches"?"Higher levels require more shoulder lift and return. Adjust between sessions.":(exercise==="pushups"&&strictness===2?"Similar to v0.4.":strictness<=4?"Forgiving depth and extension.":strictness<=6?"Balanced depth and extension.":"More demanding depth and extension.")+" Adjust between sessions.";
  try{localStorage.setItem(strictnessKey(),String(strictness));}catch(e){}
}
function selectExercise(value){
  if(session){$("exerciseSelect").value=mode;return;}
  $("exerciseSelect").disabled=false;
  const next=["auto","squats","crunches"].includes(value)?value:"pushups";
  if(next!==mode){reps=total=sets=failedTotal=0;updateStats();$("restValue").textContent="—";}
  mode=next;resetAuto();resetFraming();resetReadiness();
  $("exerciseSelect").value=mode;
  $("singleSettings").hidden=mode==="auto";$("autoSettings").hidden=mode!=="auto";$("autoBreakdown").hidden=mode!=="auto";
  if(mode==="auto"){
    exerciseTotals=emptyExerciseTotals();updateStats();refreshAutoLevels();
    $("angleLabel").textContent="Joint angle";$("angleValue").textContent="—";
    $("framingHint").textContent="Phone upright, low and side-on. Keep the relevant arm, torso or leg joints visible. Hold each new starting position until you hear the readiness cue.";
    $("activityState").textContent="Ready when you are";
    try{localStorage.setItem(EXERCISE_KEY,mode);}catch(e){}return;
  }
  exercise=next;
  $("angleLabel").textContent=exercise==="crunches"?"Hip angle":exercise==="squats"?"Knee angle":"Elbow angle";
  $("angleValue").textContent="—";
  $("settingsName").textContent=exercise==="crunches"?"Crunch settings":exercise==="squats"?"Squat settings":"Push-up settings";
  $("strictnessName").textContent=exercise==="crunches"?"Crunch strictness":exercise==="squats"?"Squat strictness":"Push-up strictness";
  $("framingHint").textContent=exercise==="crunches"?"Phone upright, low and side-on. Lie on your back, knees bent. Keep one shoulder, hip and knee visible; feet and head may be outside the frame. Wait for the spoken readiness cue.":exercise==="squats"?"Phone upright, low and side-on. Keep one hip, knee and ankle in view; head and shoulders may be outside the frame. Wait for the spoken readiness cue.":"Phone upright, low to the floor, side-on. Fit your whole body in the preview. After starting the session, wait for the spoken readiness cue.";
  $("activityState").textContent="Ready when you are";
  strictness=5;
  try{setStrictness(localStorage.getItem(strictnessKey())??5);localStorage.setItem(EXERCISE_KEY,mode);}catch(e){setStrictness(5);}
}
// Optional launch preferences. Browser/OS permission remains authoritative.
const AUTO_CAMERA_KEY="dojoTrackerAutoCamera", SENSEI_KEY="dojoTrackerSensei";
function savedOptIn(key){try{return localStorage.getItem(key)==="true";}catch(e){return false;}}
let autoCameraEnabled=savedOptIn(AUTO_CAMERA_KEY),senseiEnabled=savedOptIn(SENSEI_KEY);
let senseiRecognizer=null,senseiRetryTimer=null,senseiStartTimer=null,senseiListening=false;
let senseiManualStop=false,senseiBlocked=false,senseiRapidEnds=0,senseiStartedAt=0,senseiLastCommand="",senseiLastAt=0,lastFinishedForSensei=null;
let senseiMessage="",senseiTestMode=false;
let senseiInterimTimer=null;
const SENSEI_STABLE_MS=1100;
let senseiDiag=freshSenseiDiag();
function freshSenseiDiag(){return {starts:0,audio:0,sound:0,speech:0,interim:0,final:0,accepted:0,ends:0,error:"—",heard:"—",match:"—",event:"Waiting",source:""};}
function clearSenseiDiagnostics(){senseiDiag=freshSenseiDiag();renderSenseiDiagnostics();}
function renderSenseiDiagnostics(){
  // Use textContent rather than HTML for recognised words. Only ephemeral UI
  // state; do not put this into storage, diagnostics exports or console logs.
  const d=senseiDiag;
  const summary="Recognition starts: "+d.starts+" · Audio: "+d.audio+" · Sound: "+d.sound+" · Speech: "+d.speech+" · Interim: "+d.interim+" · Final: "+d.final+" · Accepted: "+d.accepted+" · Ends: "+d.ends;
  const text=summary+"\nLast event: "+d.event+"\nHeard: "+d.heard+"\nCommand: "+d.match+"\nError: "+d.error;
  for(const id of ["senseiLiveDiagnostic","senseiTestDiagnostic"]){$(id).textContent=text;}
}
function senseiEvent(key,event){senseiDiag[key]++;senseiDiag.event=event;renderSenseiDiagnostics();}
function senseiWords(transcript,final,command){
  senseiDiag[final?"final":"interim"]++;
  senseiDiag.heard=String(transcript??"").slice(0,220)||"(empty result)";
  senseiDiag.event=final?"Final speech result":"Interim speech result";
  senseiDiag.match=final?(command?"Matched: "+command:"No command matched"):(command?"Checking stable phrase: "+command:"Waiting for a complete command");
  renderSenseiDiagnostics();
}
const senseiConstructor=()=>window.SpeechRecognition||window.webkitSpeechRecognition;
function senseiWorkoutEligible(){return senseiEnabled&&!!stream&&!!landmarker&&!starting&&!document.hidden&&visiblePage==="workout";}
function senseiEligible(){return senseiWorkoutEligible()||senseiTestMode&&senseiEnabled&&!stream&&!starting&&!document.hidden&&visiblePage==="settings";}
function refreshSenseiBar(){
  $("senseiBar").hidden=!senseiEnabled||visiblePage!=="workout";
  $("senseiDiagnostics").hidden=!senseiEnabled||visiblePage!=="workout";
  $("senseiTestButton").disabled=!senseiEnabled||!senseiConstructor()||!!stream||starting;
  $("senseiTestButton").textContent=senseiTestMode?"Stop test":"Test voice";
  $("senseiTestStatus").textContent=!senseiEnabled?"Enable Sensei voice commands first.":!senseiConstructor()?"Speech recognition is not available in this browser.":senseiTestMode?senseiMessage||"Listening for test phrase":senseiDiag.source==="test"?senseiMessage||"Test finished — review results.":"Tap Test voice, then say the test phrase.";
  const supported=!!senseiConstructor(),eligible=senseiWorkoutEligible();
  const label=!supported?"Sensei unavailable in this browser":!stream?"Sensei ready when camera is on":starting?"Sensei waiting for camera":senseiMessage||(senseiListening?"Sensei listening":"Sensei not listening");
  $("senseiStatus").textContent=label;
  $("senseiListen").hidden=!supported||!eligible;
  $("senseiListen").textContent=senseiListening||senseiRecognizer||senseiRetryTimer!==null?"Stop listening":senseiBlocked?"Retry":"Listen";
  $("senseiBar").setAttribute?.("data-listening",String(senseiListening));
}
function cancelSenseiInterim(){if(senseiInterimTimer!==null){clearTimeout(senseiInterimTimer);senseiInterimTimer=null;}}
function stopSensei(message=""){
  cancelSenseiInterim();senseiTestMode=false;
  if(senseiRetryTimer!==null){clearTimeout(senseiRetryTimer);senseiRetryTimer=null;}
  if(senseiStartTimer!==null){clearTimeout(senseiStartTimer);senseiStartTimer=null;}
  const old=senseiRecognizer;senseiRecognizer=null;senseiListening=false;senseiMessage=message;
  if(old)try{old.abort();}catch(e){}
  refreshSenseiBar();
}
function parseSenseiCommand(transcript){
  const phrase=String(transcript??"").toLowerCase().replace(/[^a-z ]/g," ").replace(/ +/g," ").trim();
  const m=phrase.match(/^(?:sensei|sensai|sensay|sen sei|sense say) (start session|pause|resume|finish set|finish session|summary)$/);
  return m?.[1]??null;
}
function senseiSummary(){
  if(session&&mode==="auto"){
    const counts=EXERCISES.map(e=>exerciseName(e)+" "+exerciseTotals[e].reps+(exerciseTotals[e].failed?", "+exerciseTotals[e].failed+" failed":""));
    return counts.join(". ")+". Total "+total+" reps, "+sets+" sets completed.";
  }
  if(session)return exerciseName()+", "+total+" repetitions, "+sets+" sets completed"+(failedTotal?", "+failedTotal+" failed":"")+".";
  const r=lastFinishedForSensei;
  if(!r)return "No workout recorded in this visit.";
  const grouped=emptyExerciseTotals();
  for(const set of r.sets??[]){const e=reportExercise(set,r);if(!e)continue;grouped[e].reps+=numberOrZero(set.reps);grouped[e].failed+=numberOrZero(set.failed);grouped[e].sets++;}
  const lines=EXERCISES.filter(e=>grouped[e].sets).map(e=>exerciseName(e)+" "+grouped[e].reps+(grouped[e].failed?", "+grouped[e].failed+" failed":""));
  return "Last session. "+r.totalReps+" repetitions, "+r.totalSets+" sets. "+lines.join(". ")+".";
}
function executeSensei(command){
  if(!senseiWorkoutEligible()||senseiManualStop||senseiBlocked||senseiTestMode)return false;
  if(!["start session","pause","resume","finish set","finish session","summary"].includes(command))return false;
  const now=Date.now();
  if(command===senseiLastCommand&&now-senseiLastAt<2000)return false;
  senseiLastCommand=command;senseiLastAt=now;
  // Record accepted command names only, not raw voice transcripts.
  diagnosticEvent("voice_command",{command});
  switch(command){
    case "start session":if(!session){startSession();diagnosticEvent("voice_command",{command});}else speak("Session already started");break;
    case "pause":if(session&&!paused)togglePause();else speak("No active workout to pause");break;
    case "resume":if(session&&paused)togglePause();else speak("No paused session");break;
    case "finish set":if(session&&activeSet)finishSet("Voice command");else speak("No active set");break;
    case "finish session":if(session){finishSession();$("sessionReport").scrollIntoView?.({block:"start",behavior:"auto"});}else speak("No active session");break;
    case "summary":speak(senseiSummary());break;
  }
  return true;
}
function failSensei(message){
  senseiBlocked=true;stopSensei(message+(senseiTestMode?" — tap Test voice to retry":" — tap Retry"));
}
function scheduleSensei(delay=700){
  if(!senseiEligible()||senseiManualStop||senseiBlocked||senseiRecognizer||senseiRetryTimer!==null)return;
  senseiMessage="Sensei waiting for quiet…";refreshSenseiBar();
  senseiRetryTimer=setTimeout(()=>{
    senseiRetryTimer=null;
    if(speechActive||feedbackQueue.length||pendingRep){scheduleSensei(500);return;}
    startSensei();
  },delay);
}
function startSensei(userGesture=false){
  if(userGesture){senseiBlocked=false;senseiManualStop=false;senseiRapidEnds=0;senseiMessage="";clearSenseiDiagnostics();}
  if(!senseiEligible()||senseiManualStop||senseiBlocked||senseiRecognizer||senseiRetryTimer!==null){refreshSenseiBar();return;}
  if(!senseiTestMode&&(speechActive||feedbackQueue.length||pendingRep)){scheduleSensei(500);return;}
  const Recognition=senseiConstructor();
  if(!Recognition){refreshSenseiBar();return;}
  let r;
  try{
    r=new Recognition();r.lang="en-AU";r.continuous=false;r.interimResults=true;r.maxAlternatives=1;
    senseiDiag.source=senseiTestMode?"test":"workout";senseiDiag.event="Recognition requested";renderSenseiDiagnostics();
    senseiRecognizer=r;senseiMessage="Starting Sensei…";senseiStartedAt=Date.now();
    r.onstart=()=>{if(senseiRecognizer!==r)return;if(senseiStartTimer!==null){clearTimeout(senseiStartTimer);senseiStartTimer=null;}senseiListening=true;senseiStartedAt=Date.now();senseiMessage="Sensei listening";senseiEvent("starts","Recognition start event");refreshSenseiBar();};
    r.onaudiostart=()=>{if(senseiRecognizer===r)senseiEvent("audio","Audio input started");};
    r.onsoundstart=()=>{if(senseiRecognizer===r)senseiEvent("sound","Sound detected");};
    r.onspeechstart=()=>{if(senseiRecognizer===r)senseiEvent("speech","Speech detected");};
    r.onspeechend=()=>{if(senseiRecognizer===r){senseiDiag.event="Speech ended";renderSenseiDiagnostics();}};
    r.onnomatch=()=>{if(senseiRecognizer===r){senseiDiag.event="Browser returned no match";senseiDiag.match="No recognition match";renderSenseiDiagnostics();}};
    let accepted=false,pendingCommand=null;
    const accept=(command,source)=>{
      if(accepted||senseiRecognizer!==r||!senseiEligible())return;
      accepted=true;cancelSenseiInterim();senseiDiag.accepted++;
      if(senseiTestMode){
        senseiDiag.match="Matched: "+command+" (test only) — "+source;
        renderSenseiDiagnostics();stopSensei("Test finished — review results.");return;
      }
      // Single utterance: detach before abort and before audible feedback.
      // Re-arm after the speech queue has cleared.
      senseiRapidEnds=0;stopSensei();
      const acted=executeSensei(command);
      senseiDiag.match=(acted?"Executed: ":"Matched but ignored: ")+command+" — "+source;
      senseiDiag.event="Command accepted ("+source+")";
      renderSenseiDiagnostics();scheduleSensei(900);
    };
    r.onresult=event=>{
      if(accepted||senseiRecognizer!==r||!senseiEligible())return;
      // A changed or extended transcript invalidates the previous candidate.
      cancelSenseiInterim();pendingCommand=null;
      for(let i=event.resultIndex??0;i<event.results.length;i++){
        const result=event.results[i],transcript=result[0]?.transcript;
        const command=parseSenseiCommand(transcript);
        senseiWords(transcript,!!result.isFinal,command);
        if(result.isFinal&&command){accept(command,"final");return;}
        pendingCommand=result.isFinal?null:command;
      }
      if(pendingCommand){
        const candidate=pendingCommand;
        senseiInterimTimer=setTimeout(()=>{
          senseiInterimTimer=null;
          if(pendingCommand===candidate)accept(candidate,"stable interim");
        },SENSEI_STABLE_MS);
      }
    };
    r.onerror=event=>{
      if(senseiRecognizer!==r)return;
      senseiDiag.error=String(event.error??"unknown").slice(0,80);senseiDiag.event="Recognition error";renderSenseiDiagnostics();
      if(event.error==="no-speech")return; // normal end will restart if allowed
      const denied=["not-allowed","service-not-allowed"].includes(event.error);
      failSensei(denied?"Microphone or speech permission unavailable":"Voice recognition unavailable");
    };
    r.onend=()=>{
      if(senseiRecognizer!==r)return;
      // If the service ends before confirming an interim phrase, do not
      // execute it early; the ordinary stability timer is deliberately cancelled.
      cancelSenseiInterim();
      const lifetime=Date.now()-senseiStartedAt;
      if(senseiStartTimer!==null){clearTimeout(senseiStartTimer);senseiStartTimer=null;}
      senseiRecognizer=null;senseiListening=false;senseiEvent("ends","Recognition ended");
      if(senseiTestMode){senseiTestMode=false;senseiMessage="Test finished — review results.";refreshSenseiBar();return;}
      if(!senseiEligible()||senseiManualStop||senseiBlocked){refreshSenseiBar();return;}
      senseiRapidEnds=lifetime<2500?senseiRapidEnds+1:0;
      if(senseiRapidEnds>=2){failSensei("Voice recognition stopped");return;}
      senseiMessage="Reconnecting Sensei…";refreshSenseiBar();
      scheduleSensei(800);
    };
    senseiStartTimer=setTimeout(()=>{if(senseiRecognizer===r&&!senseiListening){senseiDiag.error="start-timeout";senseiDiag.event="Recognition start timed out";renderSenseiDiagnostics();failSensei("Voice recognition did not start");}},8000);
    r.start();
    refreshSenseiBar();
  }catch(e){senseiDiag.error=String(e?.name??"start-error").slice(0,80);senseiDiag.event="Recognition start failed";renderSenseiDiagnostics();failSensei("Voice recognition unavailable");}
}
function setAutoCamera(value){autoCameraEnabled=!!value;try{localStorage.setItem(AUTO_CAMERA_KEY,String(autoCameraEnabled));}catch(e){}}
function setSensei(value){
  senseiEnabled=!!value;try{localStorage.setItem(SENSEI_KEY,String(senseiEnabled));}catch(e){}
  if(!senseiEnabled){stopSensei();clearSenseiDiagnostics();}else{senseiManualStop=false;senseiBlocked=false;senseiRapidEnds=0;startSensei();}
  refreshSenseiBar();
}
$("autoCamera").checked=autoCameraEnabled;
$("senseiEnabled").checked=senseiEnabled;
$("autoCamera").addEventListener("change",()=>setAutoCamera($("autoCamera").checked));
$("senseiEnabled").addEventListener("change",()=>setSensei($("senseiEnabled").checked));
$("senseiListen").addEventListener("click",()=>{
  if(senseiRecognizer||senseiRetryTimer!==null){senseiManualStop=true;stopSensei("Sensei stopped");}
  else startSensei(true);
});
$("senseiTestButton").addEventListener("click",()=>{
  if(senseiTestMode){stopSensei("Test stopped — review results.");return;}
  if(!senseiEnabled||!!stream||starting||visiblePage!=="settings"||document.hidden)return;
  stopSensei();senseiTestMode=true;startSensei(true);
});
renderSenseiDiagnostics();refreshSenseiBar();
try{$("announceFailures").checked=localStorage.getItem(FAIL_AUDIO_KEY)!=="false";selectExercise(localStorage.getItem(EXERCISE_KEY)??"pushups");}catch(e){selectExercise("pushups");}
$("exerciseSelect").addEventListener("change",()=>selectExercise($("exerciseSelect").value));
$("strictness").addEventListener("input",()=>setStrictness($("strictness").value));
for(const e of EXERCISES){const id=autoLevelControls[e][0];$(id).addEventListener("input",()=>setAutoLevel(e,$(id).value));}
$("announceFailures").addEventListener("change",()=>{
  try{localStorage.setItem(FAIL_AUDIO_KEY,String($("announceFailures").checked));}catch(e){}
  if(!$("announceFailures").checked&&pendingRep?.kind==="fail")clearPendingCounts("failure_audio_disabled");
});
try{audioInterval=validInterval(localStorage.getItem(AUDIO_INTERVAL_KEY))??1;}catch(e){}
$("audioInterval").value=String(audioInterval);
$("audioInterval").addEventListener("input",()=>updateAudioInterval());
$("audioInterval").addEventListener("change",()=>updateAudioInterval(true));
try{lastReport=JSON.parse(localStorage.getItem(DIAG_KEY)||"null");}catch(e){}
updateReportStatus();
$("exportDiagnostics").addEventListener("click",exportReport);
setInterval(tickRest,250);
$("pauseButton").addEventListener("click",togglePause);
$("settingsNav").addEventListener("click",()=>showPage("settings"));
$("workoutNav").addEventListener("click",()=>showPage("workout"));
$("audioEnabled").addEventListener("change",()=>{
  if($("audioEnabled").checked){pumpSpeech();return;}
  clearPendingCounts("audio_disabled");for(const job of feedbackQueue)dropSpeech(job,"audio_disabled");feedbackQueue=[];
  if(speechActive){dropSpeech(speechActive,"audio_disabled");speechActive=null;clearTimeout(speechWatchdog);speechWatchdog=null;try{speechSynthesis.cancel();}catch(e){}}
});
$("testAudio").addEventListener("click",()=>speak("Dojo Tracker audio test. Ten repetitions."));
$("cameraButton").addEventListener("click",()=>stream?stopCamera():startCamera());
$("sessionButton").addEventListener("click",startSession);
$("finishSetButton").addEventListener("click",()=>finishSet("Manually finished"));
$("finishSessionButton").addEventListener("click",()=>{if(!session)return;finishSession();$("sessionReport").scrollIntoView?.({block:"start",behavior:"auto"});});
$("exportButton").addEventListener("click",exportCSV);
$("clearHistoryButton").addEventListener("click",()=>{if(confirm("Delete all training history saved in this browser?")){localStorage.removeItem(STORAGE_KEY);renderHistory();}});
window.addEventListener("pagehide",()=>{stopSensei();clearSenseiDiagnostics();if(stream||starting)stopCamera();});
document.addEventListener("visibilitychange",()=>{
  if(document.hidden){stopSensei();clearSenseiDiagnostics();if(starting)stopCamera();if(session&&!paused)togglePause();}
  else if(stream)startSensei();
});
window.addEventListener("load",()=>{if(autoCameraEnabled&&!document.hidden&&visiblePage==="workout")startCamera(true);});
if("serviceWorker" in navigator) window.addEventListener("load",()=>navigator.serviceWorker.register("./sw.js").catch(console.warn));
renderHistory();updateStats();
let availableVersion=null, updateChecking=false;
function applyUpdate(){
  if(session||stream){$("updateStatus").textContent="Finish the session and stop the camera before updating.";return;}
  if(!availableVersion)return;
  location.replace("./?v="+encodeURIComponent(availableVersion)+"&fresh="+Date.now());
}
async function checkForUpdate(manual=false){
  if(updateChecking||typeof fetch!=="function")return;
  updateChecking=true;
  try{
    const response=await fetch("./version.json?check="+Date.now(),{cache:"no-store"});
    if(!response.ok)throw Error("version check failed");
    const info=await response.json();
    if(!/^\d+\.\d+(?:\.\d+)?$/.test(info.version))throw Error("invalid version");
    if(info.version!==VERSION){
      availableVersion=info.version;
      $("updateBanner").hidden=false;
      $("updateStatus").textContent="Version "+info.version+" is available. Update when not training.";
    }else if(manual){$("updateBanner").hidden=false;$("updateStatus").textContent="You're on version "+VERSION+".";}
    $("applyUpdate").hidden=!availableVersion;
  }catch(e){if(manual){$("updateBanner").hidden=false;$("updateStatus").textContent="Could not check for updates. Try again when online.";}}
  finally{updateChecking=false;}
}
$("checkUpdates").addEventListener("click",()=>checkForUpdate(true));
$("applyUpdate").addEventListener("click",applyUpdate);
window.addEventListener("load",()=>checkForUpdate());
document.addEventListener("visibilitychange",()=>{if(!document.hidden)checkForUpdate();});
