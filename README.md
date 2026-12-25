# Dojo Tracker — v0.7.4

This is an early, private-use Progressive Web App (PWA) prototype. It currently attempts camera-assisted push-up, squat and crunch repetition counting using MediaPipe Pose Landmarker.

## Important limitations
- This is a proof of concept, not a validated fitness product. The rep thresholds are deliberately simple and may miscount depending on camera angle, range of motion, clothing, lighting and body visibility.
- It estimates repetitions from relative elbow flexion, shoulder-to-wrist travel, and optional 3D pose angle, with a visible approximately horizontal torso. The less-visible ankle no longer prevents tracking when the arm and torso are visible. Thresholds are provisional. It does not assess technique or safety.
- Set completion is provisionally inferred after 12 seconds without a completed attempt, including when you leave the frame. Slow repetitions or long holds may split a set. You can also finish a set manually.
- The pose model and MediaPipe runtime load from public CDNs. An internet connection is needed to load them; the app shell itself is cached for later visits, but full offline model operation is not implemented yet.
- Camera access requires HTTPS (or localhost during development).
- Training data is stored in this browser's local storage. Clearing browser website data can erase it. Export CSV regularly. This is not cloud backup.

## Run locally on Windows
1. Install a current version of Python 3 if it is not already installed.
2. Open PowerShell in this folder.
3. Run: `python -m http.server 8000`
4. On the same PC, open `http://localhost:8000`.
5. Grant camera permission. A webcam is useful for an initial interface test.

For testing on an iPhone, the app must be served over HTTPS. A free static hosting provider can be used, but account setup and provider terms need checking before choosing one. Do not use a paid plan or custom domain unless you have explicitly agreed to the cost.

## Current controls
- Start camera: requests camera permission and loads the pose model. Portrait preview fits the full sensor image without cropping; front camera is preferred.
- Start session: begins a five-second countdown, then waits for the selected exercise’s starting position. Listen for the spoken readiness cue before starting.
- Pause / Resume: suspend counting and the rest timer without discarding the current set.
- Finish set: manually mark the current non-empty set complete.
- Finish session: saves a session if at least one successful or failed attempt was recorded.
- Export CSV: exports set-level records.
- Audio settings: test audio and enter a single positive whole number for spoken repetition intervals (1 by default). Counts restart per set and have no 100-rep limit. The interval is retained on this device. The app announces body detection, readiness, loss of tracking, and set and session totals.
- Test report and tracking overlay: optionally show joints and collect numeric diagnostics. Finish the session even when zero reps were counted, then expand this section and tap Export test report. The latest completed report is saved locally when possible. The report contains timestamps relative to session start, camera size, joint visibility, angle measurements, state transitions, count/rejection reasons, and audio request/start/end/drop events when reported by the browser. It contains no images or video and is not uploaded automatically. Recording is capped at 6,000 samples; turn off diagnostics after testing.
- Training history: expand to view previous sessions and export. The original storage key and existing CSV columns are preserved. Failed reps and strictness are appended; older sessions have blank values for these fields.

## Next development steps
1. Test camera framing and push-up counting on the iPhone.
2. Tune the thresholds and set inactivity rule using real sessions.
3. Add manual rep correction and session editing.
4. Add crunches, flexible circuits and progression.
5. Add kata recognition as a separate, more challenging computer-vision project.
6. Improve backup/export and offline model availability.

## Updating an existing GitHub Pages installation
Extract the ZIP and upload the eight files inside the dojo_tracker folder into the existing repository root, replacing the old files. Commit changes and wait for Pages to deploy. Open the existing web address; close and reopen the Home Screen app if necessary. Confirm the header says PROTOTYPE 0.6. Do not clear Safari data or remove the app simply to force a refresh; this can erase local history. Export a CSV before updating if you have records to protect. No new paid services are required.

## Scope
Push-up and squat counting are implemented as selectable single-exercise sessions. Crunches, automatic activity transitions, circuits and kata recognition remain future work. The push-up detector needs real iPhone testing, especially floor-level portrait framing, body visibility, repetition accuracy and speech.

## v0.3 validation
Synthetic landmark tests exercised countdown, position readiness, relaxed ankle visibility, reduced projected elbow angles, standing rejection, tracking loss, automatic rest, pause/resume, preserved history and zero-count reports. Actual iPhone camera recognition and speech timing remain unverified.

## v0.4 changes
Adaptive return thresholds measure the relative rise within each movement cycle. A substantial upward turning point can complete a cycle when the previous projected extension is not reached. Brief side occlusion is tolerated before switching sides; longer gaps still reset the cycle to avoid inferring invisible reps. A bounded speech queue keeps just the latest pending rep count instead of accumulating stale announcements, so very quick reps may not each be spoken. The app checks a small version file when launched or brought to the foreground, and offers an update button when a new version is found. Check for updates is also available at the bottom of the page. Updates are blocked while the camera or session is active. No storage clearing is required.

Validated using synthetic movement tests, a mocked delayed speech engine, and numerical samples from a real test report (no independent rep count available). The last selected section replayed five detected cycles vs two recorded originally. Sample replay is not full-rate pose detection and is not proof of accuracy; real iPhone tests remain necessary.


## v0.4.1 changes
- Push-up settings: adjustable strictness 1–10, default 5; 2 approximates v0.4. Higher levels require greater estimated depth and return. Saved on this device; change only between sessions.
- An identifiable shallow downward/upward cycle is recorded as a failed attempt, not a successful rep. Inadequate extension can be rejected at the next confirmed downward reversal. Unfinished or unobservable movements and very small motions may be ignored rather than inferred as failures. These are approximate, camera-relative criteria, not a form or safety assessment.
- Audio settings: optional spoken “Fail” independent of the milestone interval. Failure/rep cues share a latest-attempt queue to avoid audio backlog. Summaries take priority.
- Failed attempts appear in session totals, set summaries, history, CSV and diagnostic reports. Failure-only sets and sessions are retained. Older sessions are not changed.
- Synthetic tests: 10 full, 5 shallow, 10 full (20 accepted and 5 failed), strictness 1/5/10, tracking interruption, pause/rest, history, and optional fail audio. Previous sampled diagnostic replay is not ground truth and does not validate the new strictness thresholds. Test on the actual iPhone and adjust to the desired range.


## v0.5 — squats
- Choose Push-ups or Squats before starting a session. The chosen exercise stays locked until the session ends. Automatic exercise switching is future work.
- Squat detection uses a visible side-on standing reference, projected knee bend and hip-to-ankle height change. A return toward the starting height and knee angle completes the cycle. No need to force knee lockout. Start standing and wait for the readiness cue; keep hips, knees and feet visible.
- Squat strictness 1–10 is saved separately from push-up strictness. Default 5, but select a level that recognises your comfortable movement. This is an estimated range-of-motion filter, not a form or safety assessment; do not force depth. Shallow identifiable attempts are rejected; very small motions, tracking loss and ambiguous movement may be ignored. 
- The 12-second inactivity timer, pause, failure feedback, milestone speech and push-up cycle algorithm are unchanged.
- History, report and CSV identify exercises; historical sessions without an exercise field are shown as push-ups. The new Exercise column is appended to the CSV.
- Tested with synthetic landmark sequences (20 valid and 5 shallow squats, low/high strictness, pause, stepping, occlusion, countdown, inactivity, and separate settings), plus the full v0.4.1 push-up regression suite. Real iPhone squat accuracy has not yet been tested.


## v0.5.1 — camera framing
- Camera settings: Full frame (default) requests 960 × 1280, 3:4, with native/no-resize preference where supported. Tall portrait requests 720 × 1280, 9:16. Original v0.5 mode requests the old settings without the new zoom preference. All are requests, not guarantees of sensor orientation or wider field of view; the browser may return a landscape frame. No software crop, stretch or rotation is applied to the tracking image.
- Front camera by default. Rear camera and any browser-listed camera options are available after permission. Stop the camera before selecting a different format/lens, then restart to apply it. Listed device selections stay only for the current page; front/rear choices and other settings are saved.
- Widest available zoom requests the minimum zoom only if the browser exposes a zoom capability. It does not guarantee access to an ultra-wide lens. Original v0.5 mode does not modify zoom. On overconstrained requests a compatibility capture is tried once; permission failures are not retried.
- Camera settings display actual video dimensions, orientation, and zoom availability. Reports include requested format, returned video/track dimensions, screen orientation, zoom status, and recent pre-session framing statuses, but not device identifiers, labels, images or video.
- Stable, rate-limited audio guidance before the session helps check standing head/feet visibility and framing. No new announcements interrupt an active session. Both counting algorithms and the 12-second inactivity timer remain unchanged.
- Tested with mocked media APIs, synthetic movement tests and the full v0.5 regression suite. Real iPhone camera format/zoom capabilities and reduced standing distance remain to be verified.


## v0.5.2 — lower-body squat framing and tracking stability
- Squats can use one visible hip, knee and ankle. Head and upper body no longer need to be inside the image; if shoulder/torso landmarks are confidently visible, the original upright-position check still applies. Start in a standing position and wait for readiness. Keep the hip visible at the top of the movement and the ankle visible at the bottom of the image.
- Pre-session guidance now checks only the relevant leg landmarks, with a small frame-edge margin, and says “Legs in view. Ready to start session.” when standing leg landmarks are visible.
- Moderate foot/scale variation during a squat is tolerated; excessive changes are held briefly rather than immediately resetting. A sustained change resets the standing reference. An accepted repetition must return near the original stance. Invisible joints are not inferred. Reports now include normalized foot displacement, scale variation, upper-body visibility, hold status and reference-reset events.
- Existing push-up algorithm, squat strictness range/depth thresholds, audio and 12-second inactivity rule are retained. Camera preferences and local training history are retained.
- Synthetic tests cover cropped upper body, full and shallow squats, moderate ankle jitter, transient larger geometry spikes, sustained repositioning, tracking loss and previous regressions. The real diagnostic report did not include per-frame foot coordinates so the previous missed squat cycles cannot be fully replayed. Actual closer-distance recognition depends on whether the pose model can detect the visible leg on the iPhone. No claim of guaranteed reduced distance.


## v0.5.3 — squat depth and return tolerance
- Measured knee-angle depth within 3 degrees of the chosen strictness threshold (2 at levels 9–10) can pass only if there is corroborating hip travel at least 0.025 leg lengths beyond the depth threshold.
- Near-standing knee-angle tolerance is extended by 4 degrees (2 at levels 9–10) only when hip height has nearly returned to the standing reference. Existing stance and recovery checks remain.
- Reversal detection requires a coherent upward peak and at least 65 percent recovery in angle and height; small mid-repetition fluctuations no longer end an attempt. A valid return peak can complete a cycle at the next clear descent.
- Original push-up recognition, camera capture/framing, strictness settings, local history, audio and 12-second inactivity rule remain unchanged. Buttons remain compatible with iPhone Voice Control.
- Synthetic regression tests cover borderline depth, near-standing returns, brief rebound, shallow failures, prior squat cases and push-ups. In a replay of the same downsampled v0.5.2 report angles/heights with stationary geometry, old classifier accepted 21 and failed 3; revised classifier accepted 23 and failed 1. This isolated replay omits original raw landmarks and timing, so is not a guarantee of the real-world count or accuracy. Test on the phone.

## v0.6 — Crunch detection
- Select Crunches before starting the session. Use the same low, portrait, side-on camera; full frame remains recommended. Lie on your back with knees bent; keep one shoulder, hip and knee visible. Head, feet and arms are not required.
- Wait for the spoken readiness cue. The detector measures torso-to-thigh angle and relative shoulder elevation, requires a return toward the lying reference, and rejects short completed attempts independently of the user’s chosen strictness. It ignores large hip/leg movement and tracking interruptions.
- Crunch strictness is saved separately. All existing count announcements, failure feedback, 12-second inactivity, history and numeric test reports remain available. Push-up and squat detectors remain unchanged.
- Initial thresholds are provisional: tested with synthetic landmark sequences, not yet with real crunch video on an iPhone. Select the exercise manually for now; automatic switching and combined workouts are future work. No new paid services.

## v0.6.1 — Crunch depth tolerance
Allow up to 2 degrees of projected hip-angle shortfall only if shoulder lift exceeds the selected minimum by at least 0.05 torso lengths. Existing lift minimum, return requirement, camera, audio, other exercise algorithms and storage remain unchanged. This addresses borderline rejections observed in the first real crunch test; the recorded rejection measurements pass the revised depth condition, but another camera test is required to confirm counting.

## v0.6.2 — Crunch reference and return
- Settle the lying reference before the first lift, then lock it until the set ends or tracking/reference resets. Do not drift toward partially lifted positions during a set.
- At levels 1–8 accept up to 4 degrees of projected angle shortfall only if shoulder lift exceeds the minimum by at least 0.04 torso lengths; at levels 9–10 retain the 2-degree angle margin. Both descent and return checks remain necessary.
- Treat a measured return close to both resting references as a valid return, rather than failing an otherwise deep attempt on a narrowly missed recovery percentage.
- All other exercise algorithms, settings, set completion and speech behavior remain unchanged.

## v0.7 — Auto combined mode
- Select Auto — combined before starting. Position the phone in portrait, low, side-on; use full frame. For the initial Auto classifier, keep at least one knee or ankle visible during push-ups, one hip/knee/ankle for squats, and one shoulder/hip/knee for crunches. Manual modes remain available if framing or recognition is difficult.
- Hold each starting posture until the spoken ready cue. Auto requires a stable candidate for 500 ms, then lets the existing detector acquire its own ready position. A confirmed change closes the former nonempty set and selects the corresponding detector. Uncertain repositioning is not a repetition. Brief missing pose samples can be skipped; prolonged gaps reset movement and require reacquisition. Standing during rest may select squats without recording a set.
- No pre-programmed sequence or mandatory targets: arbitrary exercise order, increments, repeated sets and omitted exercises are supported. Existing 12-second set inactivity remains; hold the same exercise to continue a set, or use Finish set manually.
- Per-exercise strictness is retained from manual mode, adjustable in Auto before starting. The live breakdown shows cumulative reps and failures per exercise; the selected set has its own count. Combined history stores set exercise, reps, failures, strictness and per-exercise totals; CSV uses the original columns, with the exercise on each set.
- Synthetic mixed-exercise tests passed. Real-world recognition, framing and switching are provisional, and the user must wait for the cue. No paid services; no camera/microphone data upload or new permissions.

## v0.7.1 — Workout screen and reporting
- Workout keeps only exercise selection, camera and session controls, live counts and a completed-session report. Settings & utilities opens a separate in-app page with strictness, camera, audio, diagnostic tools, training history, CSV export and update check. No page reload or data migration. Settings is disabled while a session is active; opening it with the camera running outside a session stops the camera so the hidden preview does not continue capturing.
- The completed session report shows total reps, sets, failures, elapsed session time (including rest), a per-exercise summary and expandable chronological set-by-set breakdown. Saved sessions offer the same detail, including all up to 200 retained records. Older records with missing failure counts display a dash. Existing CSV columns and storage keys unchanged. No exercise detector changes.

## v0.7.2 — Optional auto camera and Sensei commands
- In Settings & utilities > Camera settings, enable automatic camera startup when opening Workout. Off by default; browser/OS permission prompts remain authoritative. A blocked auto attempt stops and shows a manual Start camera fallback; it does not repeatedly ask.
- In Sensei voice commands, enable the experimental recognizer (off by default). It runs only while the Workout page is visible and the camera and model are ready; manual Listen/Retry or Stop listening is available. It uses browser-native Web Speech recognition with Australian English; the browser may process audio through its own speech service. No raw audio or transcripts are stored by Dojo Tracker; no paid API has been added.
- Commands must begin with Sensei and match one of six phrases: start session, pause, resume, finish set, finish session, summary. No interim results or unprefixed speech are acted upon. The recognizer stops on hiding the page, stopping camera, leaving Workout, or disabling the option. It permits bounded reconnection after a normal end; permission/errors require manual retry. Manual workout controls and all existing exercise recognition and reports remain unchanged.
- Safari/Home Screen speech recognition and camera permission persistence vary by iOS version; tested with simulated browser APIs, not an actual iPhone. Native support must be verified on device.

## v0.7.3 — Voice diagnostics
- With Sensei enabled, expand Voice diagnostics on Workout to see the browser's recognition starts, audio/sound/speech events, interim/final results, last recognised words, command match and error. Only final matching results execute commands. Browser events may be absent even when microphone access was granted; the display is not an independent microphone level meter.
- Settings & utilities > Sensei voice commands > Voice-only test explicitly starts a single-utterance test with the camera stopped. This test does not execute commands and does not automatically restart. Compare results with Workout to isolate camera coexistence or installed-app issues.
- Words are plain text in temporary in-memory UI only, never persisted, exported or logged. Clear when leaving the page, disabling Sensei, stopping the camera, or hiding the app. Recognition is provided by the browser and may use its external speech service. No new permissions beyond the optional speech recognition or fees. Exercise logic unchanged.

## v0.7.4 — Sensei single-utterance listening
- Try the camera-off single-utterance recognition mode on the workout screen as well. Let the camera and pose model settle and wait for queued audio feedback before starting or re-arming listening. Camera remains video-only.
- Exact complete Sensei commands can be accepted on a final result or an unchanged interim result after 1.1 seconds; subsequent changed text cancels the pending candidate, and accepting a command ends that recognition instance to prevent duplicate execution. A recognised command can still be a speech-service misrecognition, so verify the audible feedback. The camera-off test matches without executing.
- Subsequent listening is automatically re-armed after feedback. Stop listening, page visibility, errors and camera stop cancel pending recognition and command timers. No new service or fee. Exercise algorithms unchanged.
