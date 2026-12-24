# Dojo Tracker — v0.2

This is an early, private-use Progressive Web App (PWA) prototype. It currently attempts camera-assisted push-up repetition counting using MediaPipe Pose Landmarker.

## Important limitations
- This is a proof of concept, not a validated fitness product. The rep thresholds are deliberately simple and may miscount depending on camera angle, range of motion, clothing, lighting and body visibility.
- It estimates a repetition from elbow angle: extended arms -> bent arms -> extended arms, with a visible side-on horizontal body. It does not assess technique or safety.
- Set completion is provisionally inferred after 12 seconds without a completed repetition, including when you leave the frame. Slow repetitions or long holds may split a set. You can also finish a set manually.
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
- Start session: begins recording.
- Pause / Resume: suspend counting and the rest timer without discarding the current set.
- Finish set: manually mark the current non-empty set complete.
- Finish session: saves a session if at least one repetition was counted.
- Export CSV: exports set-level records.
- Audio settings: expand to configure per-set milestones and test the phone speaker. Body detection is announced once per camera start; set completion and session totals are spoken too.
- Training history: expand to view previous sessions and export. The original storage key and CSV format are unchanged.

## Next development steps
1. Test camera framing and push-up counting on the iPhone.
2. Tune the thresholds and set inactivity rule using real sessions.
3. Add manual rep correction and session editing.
4. Add squats, crunches, flexible circuits and progression.
5. Add kata recognition as a separate, more challenging computer-vision project.
6. Improve backup/export and offline model availability.

## Updating an existing GitHub Pages installation
Extract the ZIP and upload the seven files inside the dojo_tracker folder into the existing repository root, replacing the old files. Commit changes and wait for Pages to deploy. Open the existing web address; close and reopen the Home Screen app if necessary. Confirm the header says PROTOTYPE 0.2. Do not clear Safari data or remove the app simply to force a refresh; this can erase local history. Export a CSV before updating if you have records to protect. No new paid services are required.

## Scope
Only push-up counting is implemented. Squats, crunches, automatic activity transitions, circuits and kata recognition remain future work. The push-up detector needs real iPhone testing, especially floor-level portrait framing, body visibility, repetition accuracy and speech.
