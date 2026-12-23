Created by David Bachman with Codex

# iPhotosynth

[Open the scanner](https://davbachman.github.io/iPhotosynth/)

To learn more about David see https://pzacad.pitzer.edu/~dbachman/, and subscribe to his AI blog *Entropy Bonus* at https://profbachman.substack.com/.

## Brief description

Scan a small object with your iPhone and export a solid STL for 3D printing. The browser processes the camera images on the device. Freehand mode works without a printed target.

## Instructions for use

1. Open [iPhotosynth](https://davbachman.github.io/iPhotosynth/#free) in Safari. Keep the tab open and connected while you scan and build. No installation or laptop is required.
2. Choose **Freehand** → **Live scan** and allow camera and motion access. Center a still subject with some textured background visible. Tap the subject to select its color, then tap **Start scan**.
3. Circle the subject slowly. For a flower, start at **Side**, raise the phone and aim down for **Top**, then lower it below the petals and aim up for **Below**. Move gradually between heights.
4. Watch the ring for each height. Green ticks show angles where photos matched visually. To fill a gray gap, start at a green tick and move slowly through the gap. The camera retries automatically. The yellow dot marks the biggest gap.
5. Tap **Done**, review the green outlines, and choose **Build 3D model**. Enter the widest horizontal span or height in millimeters. Save the STL before closing or reloading the tab. Inspect the result in a slicer, especially thin petals, gaps and supports.

Try building even if some photos are shaky. The scanner retries with matching photos and flags unused views for review. Inspect gaps and any model labeled **Approximate** before printing.

The live camera also previews **Scan mat** and **Turntable** scans. Scan mat follows the markers as you move. Turntable shows the next rotation step. You can also combine up to three recorded laps in Freehand.

See the [scan guide](GUIDE.md) for tips, other capture modes and limitations.
