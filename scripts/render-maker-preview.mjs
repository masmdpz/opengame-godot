// Render real Maker preview photo/video with Godot on a capable host
// (GitHub Actions runner): materializes the planned scaffold from the
// frozen brief, captures viewport frames via gateway/maker-preview.ts,
// and copies preview.png/preview.mp4 to the output directory.
// Usage: bun scripts/render-maker-preview.mjs <brief.json> <out-dir>
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { startMakerPreview, getMakerPreviewJob } from '../gateway/maker-preview.ts';

const [briefPath, outDir] = process.argv.slice(2);
if (!briefPath || !outDir) {
  console.error('Usage: bun scripts/render-maker-preview.mjs <brief.json> <out-dir>');
  process.exit(2);
}
const brief = JSON.parse(await readFile(briefPath, 'utf8'));
const workspace = path.resolve('.preview-workspace');
await mkdir(workspace, { recursive: true });
await mkdir(outDir, { recursive: true });
const { previewId } = await startMakerPreview(workspace, {
  brief, render: true, frames: 36, timeoutMs: 600_000,
});
const deadline = Date.now() + 660_000;
for (;;) {
  const job = await getMakerPreviewJob(workspace, previewId);
  if (job.status === 'succeeded') {
    const artifacts = job.result?.artifacts || [];
    const image = artifacts.find(a => a.kind === 'image');
    const video = artifacts.find(a => a.kind === 'video');
    console.log('render:', job.result?.render);
    console.log('video:', job.result?.video);
    if (!image && !video) {
      console.error('Godot render produced no image/video artifacts.');
      process.exit(1);
    }
    if (image) await copyFile(image.path, path.join(outDir, 'preview.png'));
    if (video) await copyFile(video.path, path.join(outDir, 'preview.mp4'));
    break;
  }
  if (job.status === 'failed') {
    console.error('Preview failed:', job.error);
    process.exit(1);
  }
  if (Date.now() > deadline) {
    console.error('Preview render timed out, status:', job.status);
    process.exit(1);
  }
  await new Promise(r => setTimeout(r, 2000));
}
