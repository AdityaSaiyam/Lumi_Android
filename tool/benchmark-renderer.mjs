// Run from the repository root with Node 22 or later.
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync, mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import assert from 'node:assert/strict';

const baseline = '6599ea0';
const assets = 'android/app/src/main/assets/lumi';
const dir = mkdtempSync(join(tmpdir(), 'lumi-render-'));
const load = file => import(pathToFileURL(resolve(file)));
const median = samples => samples.sort((a, b) => a-b)[Math.floor(samples.length/2)];
const current = file => readFileSync(join(assets, file));
const original = file => execFileSync('git', ['show', baseline + ':' + assets + '/' + file], {maxBuffer: 8*1024*1024});
try {
  writeFileSync(join(dir, 'package.json'), '{"type":"module"}');
  for (const file of ['three.module.js', 'eyes.js', 'util.js']) {
    writeFileSync(join(dir, file), original(file));
  }
  // Expose the exact private generator from the baseline checkout.
  writeFileSync(join(dir, 'energy.js'), Buffer.concat([original('energy.js'), Buffer.from('\nexport {noiseTexture};')]));
  const {noiseTexture} = await load(join(dir, 'energy.js'));
  const {settings} = JSON.parse(current('settings.json'));
  const packed = current('energy.rg8');
  assert.deepEqual(Buffer.from(noiseTexture().image.data), packed);

  for (const [label, folder, texture] of [
    ['Original', dir, () => noiseTexture()],
    ['Optimized', assets, () => current('energy.rg8')],
  ]) {
    const {createEyes} = await load(join(folder, 'eyes.js'));
    const {Group} = await load(join(folder, 'three.module.js'));
    const textureMs = [], eyeMs = [];
    let uploads;
    for (let run=0; run<7; run++) {
      const start = performance.now();
      texture();
      textureMs.push(performance.now()-start);
      const root = new Group(), eyes = createEyes(root, settings.eyeMotion);
      eyes.reset(4317);
      const pointer = {x:0,y:0};
      const eyeStart = performance.now();
      for (let frame=0; frame<3600; frame++) {
        eyes.update(1/60, frame/60, 'Calm', settings.emotions.Calm, pointer, settings.gaze, 1, false);
      }
      eyeMs.push(performance.now()-eyeStart);
      uploads = root.children.map(eye => eye.geometry.attributes.position.version);
    }
    console.log(label, {textureMedianMs:median(textureMs), eyeMedianMs:median(eyeMs), positionUpdatesPerEye:uploads});
  }
} finally {
  rmSync(dir, {recursive:true, force:true});
}
