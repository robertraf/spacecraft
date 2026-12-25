import fs from 'node:fs'
import {gunzipSync} from 'node:zlib'
import {chromium} from 'playwright'
import assert from 'node:assert/strict'
let browser=await chromium.launch({args:['--enable-unsafe-swiftshader']})
let page=await browser.newPage()
await page.route('http://art.test/**',r=>{
 let file=new URL(r.request().url()).pathname.slice(1)
 if(!file)return r.fulfill({contentType:'text/html',body:'<script type="importmap">{"imports":{"three":"/build/three.module.js"}}</script>'})
 if(file.endsWith('.glb'))return r.fulfill({body:gunzipSync(fs.readFileSync('public/assets/models/'+file+'.gz')),contentType:'model/gltf-binary'})
 return r.fulfill({path:new URL('./node_modules/three/'+file,import.meta.url).pathname,contentType:'text/javascript'})
})
await page.goto('http://art.test/')
let files=fs.readdirSync('public/assets/models').map(f=>f.replace('.gz',''))
assert.equal(files.length,25)
let errors=[]
for(let file of [...files,'cockpit.glb']){
 let result=await page.evaluate(async file=>{
 let T=await import('three'),{GLTFLoader}=await import('/examples/jsm/loaders/GLTFLoader.js')
 let model=(await new GLTFLoader().loadAsync('/'+file)).scene
 let scene=new T.Scene(),cam=new T.PerspectiveCamera(70,16/9,.01,100)
 let r=window.renderer??=new T.WebGLRenderer({antialias:true})
 let cockpit=file.startsWith('cockpit'),tool=file.startsWith('tool'),ore=file.startsWith('ore'),prop=file.startsWith('prop'),ship=file.startsWith('ship')
 let portrait=cockpit&&window.seen
 if(cockpit)window.seen=true
 r.setSize(portrait?270:640,portrait?570:360)
 cam.aspect=portrait?9/19:16/9;cam.updateProjectionMatrix()
 scene.background=new T.Color(0x475472)
 scene.add(model,new T.HemisphereLight(0xe8faff,0xffdcc4,2))
 let light=new T.DirectionalLight(0xffedd2,2.6);light.position.set(4,7,-3);scene.add(light)
 let bounds=new T.Box3().setFromObject(model),v=new T.Vector3(),center=bounds.getCenter(v),size=bounds.getSize(new T.Vector3()),m=Math.max(...size.toArray())
 if(tool)cam.position.set(-.265,.18,.54)
 else if(!cockpit){cam.position.copy(center).add(new T.Vector3(.87,.51,-.91).multiplyScalar(m*.83));cam.lookAt(center)}
 let tris=0,mats=new Set(),meshes=0,min=Infinity
 model.traverse(o=>{if(o.isMesh){
 let g=o.geometry;tris+=(g.index||g.attributes.position).count/3;meshes++;mats.add(o.material.name)
 for(let i=0;i<g.attributes.position.count;i++)min=Math.min(min,new T.Vector3().fromBufferAttribute(g.attributes.position,i).applyMatrix4(o.matrixWorld).length())
 }})
 let ok=tris<=(prop?1200:ore?2500:tool?12000:40000)&&m>0
 let node=n=>model.getObjectByName(n)
 if(prop)ok&&=meshes===1&&mats.size===1&&bounds.min.y<0&&(file.endsWith('a.glb')?m>=6&&m<=12:file.endsWith('b.glb')?m>=2&&m<=4:m>=.3&&m<=.9)
 if(ore)ok&&=mats.size===2&&mats.has('Base')&&mats.has('Ore')&&bounds.min.y<0&&size.x>1.1&&size.x<2.1&&bounds.max.y>1&&bounds.max.y<1.8
 if(tool)ok&&=node('Muzzle')?.position.z<-.3&&(!/electric|quantum/.test(file)||!!node('Bit'))&&m>=.48&&m<.71
 if(ship)ok&&=mats.has('EngineGlow')&&size.z>9&&size.z<11&&bounds.max.y<4.8&&bounds.min.y<0&&model.getObjectsByProperty('isMesh',true).find(o=>o.material?.name==='EngineGlow').geometry.attributes.position.getZ(0)>4
 if(cockpit)ok&&=!!node('Stick')&&!!node('Throttle')&&mats.has('Screen')&&min>.25&&bounds.min.z<-.8
 r.render(scene,cam)
 return {ok,tris,dim:[...size.toArray(),bounds.min.y].map(x=>x.toFixed(2)),img:r.domElement.toDataURL(),portrait}
 },file)
 let {ok,tris,dim,img}=result
 console.log(file,fs.statSync('public/assets/models/'+file+'.gz').size,tris,dim.join(' '),ok?'':'FAIL')
 if(!ok)errors.push(file)
 fs.writeFileSync('/tmp/scart/'+file+(result.portrait?'-portrait':'')+'.png',Buffer.from(img.split(',')[1],'base64'))
}
await browser.close()
assert.deepEqual(errors,[])
