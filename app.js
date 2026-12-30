import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {STLExporter} from 'three/addons/exporters/STLExporter.js';
const $ = id => document.getElementById(id), say = t => $('status').textContent = t;
let renderer, scene, camera, controls, model, blob;

try {
  renderer = new THREE.WebGLRenderer({antialias:true});
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  $('view').append(renderer.domElement);
  scene = new THREE.Scene();
  camera = new THREE.PerspectiveCamera(45, 1, .01, 100);
  controls = new OrbitControls(camera, renderer.domElement);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x334466, 2.5), new THREE.GridHelper(6, 12, 0x24304a, 0x24304a));
  const sun = new THREE.DirectionalLight(0xffffff, 2); sun.position.set(3,5,4); scene.add(sun);
  const size = () => { const w=$('view').clientWidth, h=$('view').clientHeight; renderer.setSize(w,h); camera.aspect=w/h; camera.updateProjectionMatrix(); };
  new ResizeObserver(size).observe($('view'));
  renderer.setAnimationLoop(() => renderer.render(scene, camera));
  reset();
} catch { $('view').textContent = '3D view is unavailable: WebGL could not start.'; }

function reset(){ if(!camera) return; camera.position.set(2.5,2,3); controls.target.set(0,.7,0); controls.update(); }
$('reset').onclick = reset;
$('full').onclick = () => $('view').requestFullscreen?.();
$('wire').onclick = () => model?.traverse(o => { if(o.isMesh) o.material.wireframe = !o.material.wireframe; });

async function show(b){
  const g = await new GLTFLoader().parseAsync(await b.arrayBuffer(), '');
  if(model) { scene.remove(model); model.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }); }
  const box = new THREE.Box3().setFromObject(g.scene), s = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
  const k = 2 / Math.max(s.x,s.y,s.z);
  g.scene.position.set(-c.x, -box.min.y, -c.z);
  model = new THREE.Group(); model.add(g.scene); model.scale.setScalar(k); scene.add(model);
  blob = b; $('glb').disabled = $('stl').disabled = false; reset();
}
function save(data, name){ const a=document.createElement('a'); a.href=URL.createObjectURL(new Blob([data])); a.download=name; a.click(); setTimeout(()=>URL.revokeObjectURL(a.href), 5000); }
$('glb').onclick = () => save(blob, 'model.glb');
$('stl').onclick = () => { model.updateMatrixWorld(true); save(new STLExporter().parse(model, {binary:true}), 'model.stl'); };

const db = new Promise((ok,no) => { const r = indexedDB.open('studio',1); r.onupgradeneeded = () => r.result.createObjectStore('m',{keyPath:'id'}); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const store = async mode => (await db).transaction('m',mode).objectStore('m');
async function list(){
  const r = (await store('readonly')).getAll();
  r.onsuccess = () => { $('list').replaceChildren(...r.result.reverse().map(m => {
    const row = document.createElement('div'); row.className='row';
    const open = document.createElement('button'); open.textContent = m.name; open.onclick = () => show(m.blob);
    const del = document.createElement('button'); del.textContent = 'Delete';
    del.onclick = async () => { if(confirm('Delete this model?')) { (await store('readwrite')).delete(m.id).onsuccess = list; } };
    row.append(open, del); return row; })); };
}
list().catch(() => say('Saving is unavailable in this browser.'));

try { $('token').value = localStorage.getItem('hf') || ''; } catch {}
$('token').onchange = () => { try { localStorage.setItem('hf', $('token').value.trim()); } catch {} };

async function run(Client, space, api, input, label){
  const t = $('token').value.trim();
  const app = await Client.connect(space, {token:t, hf_token:t, events:['data','status']});
  for await (const m of app.submit(api, input)) {
    if (m.type === 'data') return m.data;
    if (m.type === 'status') {
      if (m.stage === 'error') throw new Error(m.message || 'The free GPU service rejected the request.');
      say(`${label}: ${m.stage}${m.position != null ? ', queue position ' + (m.position+1) : ''}`);
    }
  }
  throw new Error('The service ended without returning a result.');
}
function urls(v, out=[]){ if(v && typeof v === 'object') { if(typeof v.url === 'string') out.push(v.url); Object.values(v).forEach(x => urls(x,out)); } return out; }
async function download(url){ const r = await fetch(url, {headers:{Authorization:'Bearer '+$('token').value.trim()}}); if(!r.ok) throw new Error('Download failed ('+r.status+')'); return r.blob(); }

$('go').onclick = async () => {
  const prompt = $('prompt').value.trim(); let image = $('file').files[0];
  if(!$('token').value.trim()) return say('Add your free Hugging Face token in Settings first.');
  if(!prompt && !image) return say('Type a description or choose an image.');
  if(image && image.size > 10485760) return say('Choose an image under 10 MB.');
  $('go').disabled = true;
  try {
    say('Connecting…');
    const {Client, handle_file} = await import('https://cdn.jsdelivr.net/npm/@gradio/client@1.15.3/dist/index.min.js');
    if(!image) {
      const d = await run(Client, 'black-forest-labs/FLUX.1-schnell', '/infer', {prompt: prompt + ', single object, full view, three quarter angle, plain white background'}, 'Step 1 of 2, reference image');
      image = await download(urls(d)[0]);
    }
    const d = await run(Client, 'tencent/Hunyuan3D-2.1', $('mode').value, {image: handle_file(image)}, '3D generation');
    const file = urls(d).filter(u => /\.glb($|\?)/i.test(u)).pop();
    if(!file) throw new Error('No 3D file was returned.');
    const b = await download(file);
    await show(b).catch(() => say('Generated, but preview failed.'));
    blob = b; $('glb').disabled = false;
    say('Model ready.');
    (await store('readwrite')).put({id:Date.now(), name: prompt || 'Image model', blob:b}).onsuccess = list;
  } catch(e) { say('Generation failed: ' + (e.message || e.title || 'unknown error') + ' You can retry.'); }
  finally { $('go').disabled = false; }
};
