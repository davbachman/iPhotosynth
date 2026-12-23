# iPhotosynth

Scan small, opaque objects in a browser and export a closed binary STL for a 3D printer. Camera calibration, foreground selection, reconstruction, the 3D viewer and export all run in the browser. The laptop can serve the app or run it with imported photos.

## Scan in Safari

Open [iPhotosynth](https://davbachman.github.io/iPhotosynth/#free) directly in Safari on your iPhone. You can start scanning in that tab without installing anything or connecting to a laptop. Wi-Fi or cellular data works. Keep the tab open and connected through export because the browser loads some tools when you first need them.

The phone processes the images locally. Your scan stays in the tab’s memory. Save the STL to Files before reloading or closing the tab. To keep an original recording, use Camera and select **Choose video** in Freehand.

### Live Freehand

Allow camera and motion access. Tap a petal to select the subject if needed. Check that the white outline stays on the bloom, then tap **Start scan**. Move around the subject at a steady distance, keeping the same lens and phone orientation. **Pause** stops taking new photos. **Done** ends capture and opens photo review.

**Watch for green ticks.** The first photo waits for a second angle. The scanner compares details on the subject between nearby photos. It turns a tick green when a photo at that angle connects to the main group of matching views. A later photo can connect a whole stretch of earlier views. The saved and matched totals include all heights. The ring counts distinct matched angles at the current height, one tick per 10°.

**Fill gray gaps.** The orange dot shows your direction. The yellow dot marks the largest gap. Start at a green tick and move slowly across the gap at the same height. The camera tries again automatically. If the whole ring stays gray, check the white outline and focus on textured details. Smooth objects may have too few distinctive marks. You can still try building. A complete ring is optional.

After several views, a coarse model appears over the camera feed. Mint shading means a matched view faces that surface. Amber indicates an oblique or missing view. The shading estimates angle coverage and cannot detect every occlusion. The final build checks alignment across all the photos and can accept or reject views the live check judged differently. After a successful visual reconstruction, **Continue live scan** uses that result to update the ring.

### Capture the top and underside of a flower

Use **Freehand → Live scan** on a still bloom. Keep the whole flower head centered. Pick a flower with room beneath the petals for the phone. Avoid disturbing the stem.

1. Walk a slow **Side** lap with the lens near the level of the bloom or a little higher.
2. Keep circling as you raise the lens. Aim down at least 40° for the **Top**. Leave enough tilt to see texture beyond the flower. Avoid looking straight down.
3. Keep the camera pointed at the bloom as you move gradually back through the side view. Lower the lens beneath the petals and aim up at least 7° for **Below**. Try a steeper angle if the ground allows. If the color changes, pause and tap a petal to select a color for subsequent views.

The highlighted height changes automatically. Each has its own count and ring. A check mark indicates a well-covered lap. You can capture partial laps, revisit a gap or stop after any pass. Avoid jumping between heights. Photos taken as you move up or down help match the passes. **Done** opens review. Select a height to jump to its first photo, remove a poor pass or choose **Continue live scan** to collect more views in the same session. **Cancel** discards just the views since you opened the camera. **Build 3D model** combines the views that line up across passes into one mesh.

The preview combines [device orientation](https://developer.mozilla.org/en-US/docs/Web/API/DeviceOrientationEvent/requestPermission_static) with image outlines to estimate a centered orbit. It assumes the whole subject stays in view. Phone rotation alone cannot determine the actual camera position. The full build uses visual features for camera alignment. When photos cannot be matched but Live scan recorded enough directions and clear outlines, the scanner automatically builds an **Approximate model** from those angles. The scanner has no motion readings for a video or imported photos. Check proportions carefully before printing.

### Recover a shaky scan

Try **Build 3D model** before deleting or retaking photos. If the first alignment is weak, the scanner retries with smaller groups of overlapping photos. It keeps the best alignment, even when a whole pass is missing. The result lists missing passes and warns about large gaps. A solid mesh can still have inaccurate details where views are missing.

Tap the unused count to see the first skipped photo and its reason. **Next unused** moves between them. **Review photos** shows the whole set in capture order.

- Green numbers mark photos whose outlines shaped the model.
- **Tracking only** means the photo aligned with the subject. A different view supplied the outline.
- **Unused** means the scanner skipped that view. Common causes include missing outlines, poor visual matches, or an outline inconsistent with the rest of the scan.

**Back to model** returns to your print settings. You can edit a bad outline, add views, or remove a pass and rebuild. Each height holds up to 48 photos. Once full, a successful live retake can replace an unmatched photo. **Cancel** restores the photos you had when you opened the camera.

## Optional local development server

Use a current Node.js release (22.12+ or 24 LTS) and a trusted private Wi-Fi network. From this directory run

```sh
npm ci
npm run phone
```

Open [the local scanner](http://127.0.0.1:4178/) on the Mac and click **Open on phone**, or scan the QR code printed in Terminal. On the iPhone, open the link in Safari. Keep the Mac awake until you finish. Stop the server with Control-C.

The server serves only files from the compiled app. It binds to loopback and one private IPv4 address. If you use multiple network adapters, set `PHONE_IP` to the Mac’s Wi-Fi IPv4 address. The default port is 4178 and can be changed with `PORT`. The Wi-Fi link uses plain HTTP. Keep it on a trusted network, with no port forwarding.

- **Wi-Fi link** — Select **Freehand** or **Scan mat**, then **Record scan**. Start recording, walk a slow circle around the object, stop and confirm the video. The browser extracts views automatically. On devices without a native recorder the browser may offer a file picker instead. See [mobile capture inputs](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Attributes/capture).
- **HTTPS or localhost** — Select **Scan mat → Auto scan** and allow [camera access](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia). As you move, green ticks show saved angles and the orange dot tracks your current direction. Capture stops when the lap is covered. Tap **Done** to stop early, or **Pause auto scan** for the manual shutter. Reopening the camera continues the same scan. You can also choose **Scan from video**.
- **Mac only** — Run `npm start` and open the local scanner. Import photos transferred from the iPhone. JPEG or PNG works if the browser cannot decode a HEIC file.
- **Static hosting** — Run `npm run build` and serve the contents of `dist/` from an HTTPS site. Paths are relative. The app uses module workers and requires a web server.

No account, cloud processing, camera upload or app installation is required. Each browser tab is independent. Scans live in memory. Download the STL before reloading or closing the page. Keep your source photos to repeat a scan.

## First scan

Use **Try sample scan** for a rehearsal. It renders views of the reference model (a bloom in Freehand, a rabbit in the other modes), then analyzes the images through the same code as camera photos. The STL comes from the reconstruction.

### Freehand outdoors, without a mat

1. Open **Freehand** (or append `#free` to the scanner URL). For a first scan, choose a single bloom with a distinct color on a calm day. Measure its widest horizontal span or height in millimeters. Measure the part you want to keep, such as the bloom alone.
2. Tap **Record scan** and make one slow 20–30 second circle, keeping the subject centered at about half the frame width. Tilt down a little to see the top. Keep the same lens and orientation. Include stationary detail such as rocks and textured ground around the subject. Avoid wind, changing shadows and shifts in focus.
3. To use a saved recording, select **Choose video** on the phone or Mac. For more heights, use **Record pass** or **Add video**. Begin each new recording with several seconds at the side height, then gradually change elevation while continuing around the flower. Use the same starting side and direction if possible. Each of three passes can be a video or an ordered batch of up to 48 overlapping photos. Keep the browser open while processing. The in-app live overlay is unavailable in the native recorder and when importing files.
4. Check the green overlays. Use **Pick color** and tap a petal to reselect the subject throughout the set. This replaces earlier brush corrections. Use **Edit outline** to patch individual frames afterward. Empty outlines are skipped. Remove very blurry views or stray frames from the beginning or end.
5. Tap **Build 3D model**. The camera path is estimated from shared details. If too few photos line up, add overlapping views with stationary detail in the background. If a surface looks uneven, choose **Review photos**, turn off **Refine top and underside from tracked points** and build again. The app reuses the camera path when only the outlines or settings change.
6. Choose **Widest span** or **Height** and enter the measurement. The span is the largest horizontal distance across the mesh in any direction. Width and depth in the table refer to the model's X and Y axes, which may differ from the widest direction. Size is required before STL download or sharing.

Freehand is experimental. It samples 48 frames per video and runs [COLMAP in WebAssembly](https://github.com/obraia/colmap-wasm) with a local CPU descriptor matcher. It uses the same lens model for every frame. The browser estimates the camera path and triangulates the subject location. It compares nearby frames around each lap and looks for shared features between heights. Reconstruction selects up to 28 distinct directions for a level lap or up to 44 when elevations span at least 16°. It needs at least eight distinct usable views spread around at least half the subject. Gaps over 110° trigger a warning. An optional refinement uses clusters of tracked foreground points to trim the top and underside independently. The build summary identifies which surfaces had enough support. It estimates the surface between observations. Folds, thin stems and individual petals can merge or disappear, especially with motion or low contrast. Manual scaling cannot correct distorted proportions. Inspect the model and supports before printing.

### Walk around a scan mat

1. [Print the calibration sheet](public/scan-mat.pdf) at 100% on flat white paper. Check that the reference line measures 50 mm. If your print dialog scales to fit, disable that option. Keep the sheet flat.
2. Put a contrasting object in the center. It must fit within a cylinder 110 mm across and 110 mm tall. Try a simple, matte, colored figurine first. Use a white background and diffuse light.
3. Leave the object and mat fixed. Walk around them once in 20–30 seconds, aiming down at about 25–45°. Keep the whole object and three or more complete markers in view. Use the 1× lens. Good light and steady motion help the camera capture sharp frames. If the coverage ring has gaps, scan the missing arc. You can also import individual photos. Up to 32 views fit in a scan.
4. Review the green overlay on each photo. **Edit outline** lets you add, erase, zoom in, sample the backdrop and adjust sensitivity. Changing sensitivity or sampling a new background recomputes the outline, so do this before painting. Retake any problematic views.
5. Choose **Build 3D model**. Use **Fine** for additional detail if the phone has enough memory. Compare model height to the real object, adjust the height in millimeters if needed, then download or share the STL. Import in millimeters and inspect the base, dimensions, layer preview and supports in your slicer.

After three overlapping views the in-app camera overlays an estimated model. The preview follows the markers even during manual capture and disappears if the mat goes out of view. **Hide model** lets you check the original camera image.

Automatic capture uses the printed markers to estimate angle and sharpness. It skips repeated angles within 17° of a saved view, badly blurred frames, poorly aligned tags and missing or cropped silhouettes. It considers a lap covered once there are at least 12 views with no gap greater than 34°. The live camera requests video only. The phone’s native recorder may include sound in a clip, but the scanner uses only image frames. It samples up to 120 frames per video and releases the recording after analysis.

### Turntable without a printed mat

Keep the phone fixed at mid-height pointing horizontally at the rotation axis. Use a solid background and surface of the same contrasting color. Fill about 70% of the center square, leaving a margin on every side. Stand back to reduce perspective distortion. Select 8, 12, 16 or 24 photos, and take one per equal clockwise step as seen from above. After three shots, the in-app preview shows the next step. Rotate the object to match it before tapping the shutter. The scanner assumes equal steps and cannot sense rotation. Omit the repeated last angle. Import in capture order. This mode estimates proportions using parallel projection. Enter a measured height before exporting. Perspective, centering and step errors can distort the shape.

## What it can reproduce

The mat’s square tags locate each camera relative to the table. The app estimates focal length from the projected plane and separates the object from its backdrop. A worker intersects the silhouettes in a 3D grid, keeps the largest solid, fills enclosed cavities and triangulates its surface with marching tetrahedra. The mesh is seated at Z = 0. Small mat scans can use a tighter grid. The camera overlay uses a low-resolution mesh. The interactive model viewer uses WebGL 2.

This is a [visual hull](https://homepages.inf.ed.ac.uk/rbf/CVonline/LOCAL_COPIES/MANESSIS/liter/node7.html). It captures exterior shape. Features absent from every silhouette, such as blind holes, engravings, bowl interiors and hidden undercuts, can fill in. Thin features and separate pieces can disappear. Transparent or reflective objects, cast shadows, lens distortion and low contrast can all reduce accuracy. Verify dimensions independently before printing. The tool has no guaranteed physical tolerance.

## Development and verification

```sh
npm run dev
npm test
npm run build
```

For the browser checks, run `npx playwright install chromium webkit`, keep `npm start` or `npm run phone` running, and use `npm run test:browser` and `npm run test:clip` in another terminal. Localhost tests simulate a live camera moving around the mat. The clip test generates a portrait H.264 orbit with repeated angles and missing markers. Set `SCANNER_URL` to the actual Wi-Fi URL to exercise the recording input. Screenshots go under `output/playwright/`. These tests do not measure a physical iPhone, lens, printed sheet or 3D print.

The browser test also checks that a normal tab opens without an installation prompt, service worker or offline download. Run `npm run test:live` to check synthetic camera and orientation input, the evolving projected model, pauses, direction hints and cleanup. Use `npm run test:live -- --gap` to check that an unrelated photo leaves one tick gray and a matching retake fills it through reconstruction. Use `npm run test:live -- --fallback` to test automatic estimation when a plain object lacks trackable texture. Run `npm run test:subset` to test a shaky lap with obscured frames and an unrelated second pass through STL export and photo review. Run `npm run test:passes` for a three-height flower scan through STL export, and `npm run test:previews` for marker tracking, turntable steps and overlay alignment. These checks use the installed browser engines. Pass `SCANNER_URL` with a trailing slash to test a hosted project path.

Run `npm run test:freehand` with the compiled server running to generate a portrait H.264 flower lap with varying speed and framing. It tests camera and saved-video inputs, cancellation, color selection, reconstruction, and the dimensions of exported STL files in WebKit and Chromium. To reuse the generated video run `npm run test:freehand -- --reuse`. A static host must serve `.wasm` as `application/wasm`.

The PDF is regenerated from the marker definitions during build. Run `node tools/rabbit.js` to rebuild the original example sculpture. Dependency license notices are included in `dist/third-party.txt`.
