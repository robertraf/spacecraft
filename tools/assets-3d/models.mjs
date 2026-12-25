import * as T from 'three'
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js'
import {RoundedBoxGeometry} from 'three/addons/geometries/RoundedBoxGeometry.js'
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js'
import {gzipSync} from 'three/addons/libs/fflate.module.js'
import fs from 'node:fs'
globalThis.FileReader=class{async readAsArrayBuffer(b){this.result=await b.arrayBuffer();this.onloadend()}}
const W='d9d7c6',D='202932',S='566373',O='eb5920',G='Screen',V='Ion',B='Base',R='Ore',E='EngineGlow',pi=Math.PI,half=pi/2,rand=()=>T.MathUtils.seededRandom()
T.MathUtils.seededRandom(91)
let kindScale=false;let root=new T.Group(),parent=root,groups=new Map(),mode=''
function pivot(name,x,y,z){
 parent=new T.Group();parent.name=name;parent.position.set(x,y,z);root.add(parent)
}
function add(g,col,x,y,z,rx=0,ry=0,rz=0){
 if(g.index)g=g.toNonIndexed()
 if(mode==='cockpit'&&parent===root&&y<-.4&&y>-.73&&z>-.93){
 z-=.245;y+=.067
 }
 g.rotateX(rx);g.rotateY(ry);g.rotateZ(rz)
 if(mode==='tool') {
 if(parent===root&&z>0.1){z=.074+(z-.074)*.35;g.scale(.8,.8,.36)}
 if(kindScale && z<0){z*=.85;g.scale(1,1,.85)}
 }
 g.deleteAttribute('uv');g.translate(x,y,z)
 let key=mode==='prop'?'Surface':mode==='ore'?col:[G,V,E].includes(col)?col:'Hull'
 let a=[],color=new T.Color('#'+(key==='Hull'||key==='Surface'?col:'ffffff'))
 for(let i=0;i<g.attributes.position.count;i+=3){
 let tone=key==='Hull'?.94+rand()*.06:key==='Surface'?.76+rand()*.35:1
 for(let j=0;j<3;j++)a.push(...color.clone().multiplyScalar(tone).toArray())
 }
 g.setAttribute('color',new T.Float32BufferAttribute(a,3))
 if(!groups.has(parent))groups.set(parent,{})
 ;(groups.get(parent)[key]??=[]).push(g)
}
const box=(c,x,y,z,w,h,l,...r)=>add(new T.BoxGeometry(w,h,l),c,x,y,z,...r)
const pad=(c,x,y,z,w,h,l,...r)=>add(new RoundedBoxGeometry(w,h,l,1,Math.min(w,h,l)*.2),c,x,y,z,...r)
const tube=(c,x,y,z,t,b,h,n=12,...r)=>add(new T.CylinderGeometry(t,b,h,n),c,x,y,z,...r)
const axial=(c,x,y,z,t,b,h,n=16)=>tube(c,x,y,z,t,b,h,n,-half)
function rock(c,x,y,z,w,h,l,k=1,noise=.22){
 let g=new T.IcosahedronGeometry(1,k),p=g.attributes.position
 for(let i=0;i<p.count;i++){
 let a=p.getX(i),b=p.getY(i),d=p.getZ(i),f=1+noise*Math.sin(27*a+41*b+7*d)
 p.setXYZ(i,a*w*f,b*h*f,d*l*f)
 }
 g.computeVertexNormals();add(g,c,x,y,z)
}
// Positions stay exact 32-bit floats: bakedMesh() in assets.ts moves them in place, which integers cannot hold.
// Normals get 8 bits and colors 12 of 16, which gzip packs far better than floats.
// Colors above 1 do not fit, so the material carries the brightest value as a factor.
function compact(g,mat){
 let {normal,color}=g.attributes,peak=Math.max(1,...color.array)
 mat.color.multiplyScalar(peak)
 g.setAttribute('normal',new T.BufferAttribute(Int8Array.from(normal.array,v=>Math.round(v*127)),3,true))
 g.setAttribute('color',new T.BufferAttribute(Uint16Array.from(color.array,v=>Math.round(Math.round(v/peak*4095)/4095*65535)),3,true))
}
async function save(name){
 for(let [node,bins] of groups)for(let [key,gs] of Object.entries(bins)){
 let glow=[G,V,E].includes(key),mat=new T.MeshStandardMaterial({name:key,vertexColors:true,color:key===B?0x555862:glow?0x163046:0xffffff,emissive:glow?key===V?0xb632ff:0x32ffef:0,metalness:mode==='prop'?.11:.42,roughness:.54})
 let geo=mergeGeometries(gs)
 if(mode==='prop'){
 let p=geo.attributes.position
 geo.computeBoundingBox()
 let depth=-geo.boundingBox.min.y
 if(depth>.34)for(let i=0;i<p.count;i++)if(p.getY(i)<0)p.setY(i,p.getY(i)*.32/depth)
 }
 compact(geo,mat)
 node.add(new T.Mesh(geo,mat))
 }
 let glb=new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true}))
 fs.writeFileSync('public/assets/models/'+name+'.glb.gz',gzipSync(glb,{level:9,mtime:0}))
 parent=root=new T.Group();groups.clear()
}
mode='cockpit'
for(let side of [-1,1]){
 for(let i=0;i<3;i++){
 let x=side*(.31+i*.29)
 pad(D,x,-.62,-.92,.29,.34,.25,-.22)
 pad(S,x,-.6,-.78,.258,.215,.04,-.22)
 box(D,x,-.59,-.754,.236,.19,.014,-.22)
 for(let j=0;j<14;j++){
 let h=.012+.065*(1+Math.sin(j*.7+i))*.5
 box(j%5?G:O,x-.099+j*.015,-.635+h/2,-.726,.009,h,.006,-.22)
 }
 for(let j=0;j<5;j++)box(j===2?O:W,x-.09+j*.045,-.711,-.723,.03,.014,.022)
 box(G,x,-.528,-.746,.17,.006,.008)
 }
 pad(W,side*.99,-.53,-.31,.37,.32,1.26)
 for(let i=0;i<10;i++)pad(i%3?D:O,side*.91,-.36,-.7+i*.069,.115,.032,.046)
 for(let [x,z,angle] of [[.86,-.95,.27],[1.23,-.46,.45]]){
 pad(D,side*x,.1,z,.105,1.82,.15,0,0,-side*angle)
 box(S,side*x,.1,z+.073,.067,1.8,.02,0,0,-side*angle)
 for(let i=-3;i<=3;i++)box(i===-2?O:D,side*(x+i*.21*Math.sin(angle)),.1+i*.21*Math.cos(angle),z+.082,.096,.045,.035,0,0,-side*angle)
 }
}
pad(D,0,-.71,-1.225,2.18,.48,.31)
pad(S,0,-.475,-1.19,2.16,.045,.27)
pad(D,0,-.594,-.79,.34,.275,.12,-.24)
axial(S,0,-.579,-.706,.111,.118,.05,32)
axial(D,0,-.579,-.673,.102,.102,.025,32)
for(let i=0;i<40;i++){
 let a=i*pi/20
 box(i<32?G:O,.084*Math.sin(a),-.579+.084*Math.cos(a),-.657,.005,i%5?.012:.027,.005,0,0,-a)
}
for(let i=-2;i<3;i++)box(G,0,-.578+i*.014,-.654,i===0?.115:.033,.003,.002)
pad(D,0,.82,-.94,2.3,.19,.22)
for(let s of [-1,1]){
 pivot(s>0?'Stick':'Throttle',s*.456,-.795,-.744)
 tube(S,0,.127,0,.027,.038,.254)
 for(let i=0;i<6;i++)tube(D,0,i*.022,0,.081-i*.007,.089-i*.007,.018)
 pad(D,0,.27,0,s>0?.092:.204,.135,.094)
 pad(O,0,.332,.013,s>0?.056:.18,.037,.072)
 axial(G,0,.291,.052,.012,.013,.008)
}
await save('cockpit');mode=''
pad(D,0,1.92,.35,3.28,2.22,7.23)
for(let i=0;i<5;i++)pad(i===3?O:W,0,2.04,-2.31+i*1.43,3.45,2.13,1.39)
pad(W,0,1.75,-3.53,3.12,1.49,2.68,.21)
pad('163044',0,2.59,-3.27,2.88,1.19,2.26,-.39)
pad(W,0,3.2,-2.51,2.84,.24,1.68,-.22)
box(S,0,2.7,-4.31,.103,1.42,.12,-.39)
for(let s of [-1,1]){
 pad(S,s*2.25,1.74,1,2.6,.47,4.8,0,s*.23)
 for(let z of [-2.2,2.51]){
 pad(D,s*1.57,-.045,z,.94,.48,1.1)
 pad(O,s*1.57,.196,z,.79,.11,.89)
 tube(S,s*1.43,.72,z,.16,.2,1.24,10,0,0,s*.29)
 for(let i=0;i<4;i++)tube(D,s*(1.54-i*.028),.35+i*.099,z,.22,.22,.051)
 }
 let x=s*2.88
 for(let [z,r,h,c] of [[-.78,.64,.75,S],[.53,.78,1.91,W],[1.72,.79,.42,O],[2.85,.79,1.72,W],[4,.68,.68,D],[4.42,.75,.22,S],[4.57,.61,.1,E],[4.64,.39,.12,D],[4.72,.26,.06,E]])axial(c,x,1.99,z,r*.95,r,h,12)
 axial(D,x,1.99,-1.17,.53,.54,.1)
 axial(G,x,1.99,-1.23,.32,.34,.03)
 for(let j=0;j<12;j++){
 let a=j*pi/6
 box(D,x+.73*Math.sin(a),1.99+.73*Math.cos(a),3.75,.15,.12,1.1,0,0,-a)
 }
 pad(O,x,3.08,3.21,.19,1.98,1.13,.42)
 for(let j=0;j<10;j++)box(S,s*.93,3.125,1.68+j*.17,.89,.08,.1)
 for(let j=0;j<4;j++)pad(D,s*1.73,2.38,-2.59+j*.6,.09,.4,.49)
 pad(G,s*1.06,1.7,-4.859,.48,.11,.062)
}
pad(O,1.74,1.89,-1.61,.18,1.91,1.38)
pad(D,1.85,1.86,-1.61,.09,1.69,1.18)
box(G,1.91,2.57,-1.61,.05,.05,.85)
pad(S,2.83,.55,-1.61,2.39,.14,1.28,0,0,-.44)
for(let j=-5;j<=5;j++)box(D,2.86+j*.182,.63-j*.086,-1.61,.082,.046,1.21,0,0,-.44)
await save('ship')
for(let kind of ['basic','pickaxe','electric','quantum']){
 mode='tool';kindScale=kind!=='pickaxe'
 let glow=kind==='quantum'?V:G,shell=glow===V?'554786':W
 pad(D,0,.023,0,.054,.246,.061,.12)
 pad(S,.024,-.012,.028,.104,.13,.103)
 for(let j=0;j<4;j++){
 pad(D,-.009,.034-j*.029,-.026,.098,.027,.058)
 pad(W,.028,.034-j*.029,-.04,.041,.022,.041)
 }
 pad(D,-.027,.034,.019,.049,.047,.105,-.43)
 for(let [z,c,r,h] of [[.131,W,.085,.112],[.205,O,.09,.044],[.249,D,.094,.039],[.373,W,.113,.225]])axial(c,.051,-.066,z,r*.89,r,h)
 for(let j=0;j<5;j++)axial(S,.051,-.066,.28+j*.024,.108,.104,.009)
 let tip,y
 if(kind==='pickaxe'){
 tube(O,0,.189,0,.027,.024,.34)
 for(let j=0;j<6;j++)tube(D,0,.115+j*.016,0,.029,.029,.009)
 pad(shell,0,.349,0,.087,.094,.149)
 pad(S,0,.34,.119,.091,.116,.091)
 for(let i=0;i<7;i++)pad(i===1?O:S,0,.356-.0027*i*i,-.077-i*.041,.069-i*.008,.081-i*.009,.068,-i*.12)
 tip=-.349;y=.239
 }else{
 pad(D,0,.126,-.071,.168,.158,.299)
 pad(shell,0,.146,-.053,.181,.147,.223)
 pad(O,0,.143,-.18,.19,.154,.05)
 pad(D,0,.158,.063,.138,.091,.031)
 for(let j=0;j<7;j++){
 box(j===6?O:glow,-.045+j*.015,.16,.08,.009,.034,.004)
 box(S,0,.221,-.133+j*.018,.119,.006,.01)
 }
 for(let s of [-1,1]){
 pad(S,s*.094,.142,-.046,.015,.092,.167)
 box(glow,s*.103,.164,-.046,.005,.009,.132)
 for(let j=0;j<6;j++)box(D,s*.104,.129,-.104+j*.023,.006,.033,.012,.25)
 }
 y=.128
 for(let i=0;i<7;i++)axial(i%3===1?glow:D,0,y,-.227-i*.017,.093-i*.004,.092-i*.004,.018)
 if(kind==='quantum'){
 for(let s of [-1,1]){
 pad(shell,s*.109,.191,-.21,.043,.094,.35,.13)
 box(V,s*.132,.211,-.207,.006,.016,.273,.13)
 axial(V,s*.109,.17,-.037,.017,.017,.021)
 }
 }else if(kind==='electric'){
 pad(O,0,.245,-.132,.11,.046,.201)
 for(let j=0;j<5;j++)box(D,0,.269,-.173+j*.024,.082,.009,.011)
 }
 if(kind==='basic'){
 axial(S,0,y,-.385,.052,.065,.11)
 axial(O,0,y,-.443,.06,.06,.023)
 axial(glow,0,y,-.463,.041,.041,.02);tip=-.473
 }else{
 pivot('Bit',0,y,-.338*.85)
 axial(S,0,0,-.113,.002,.065,.226)
 for(let i=0;i<32;i++){
 let a=i*.52,r=.062-i*.00185
 box(i%8<2?glow:shell,r*Math.sin(a),r*Math.cos(a),-.007*i,.054-i*.0014,.026,.024,-.25,0,-a)
 }
 tip=-.564
 }
 }
 pivot('Muzzle',0,y,tip*(kindScale?.85:1))
 await save('tool-'+kind)
}
mode='ore'
for(let k of ['rock','crystal','organic','tech']){
 rock(B,0,.13,0,.79,.47,.66,2,.15)
 for(let j=0;j<7;j++){
 let a=j*2.4,x=.46*Math.sin(a),z=.39*Math.cos(a)
 if(k==='rock'){
 if(!j)rock(B,0,.57,0,.633,.61,.56,2,.13)
 rock(R,x,.65+.22*Math.cos(j),z,.222,.322,.215,1)
 }else if(k==='tech'){
 if(!j)pad(B,0,.65,0,1.25,.95,.94,.12,0,.16)
 axial(R,(j-3)*.154,.72+j*.023,0,.062,.063,1.14,8)
 box(R,(j-3)*.154,1.12+j*.023,0,.107,.087,.72,.12)
 }else if(k==='organic'){
 tube(B,x,.566,z,.035,.082,.66,7)
 rock(R,x,.94+.145*Math.cos(j),z,.223,.292,.206)
 }else{
 let h=j?.62+.18*Math.sin(j):.92
 if(!j)x=z=0
 tube(R,x,.32+h/2,z,.122,.196,h,6,x*.55,0,-x*.55)
 tube(R,x*1.27,.39+h,z+x*.27,0,.124,.171,6,x*.55,0,-x*.55)
 }
 }
 await save('ore-'+k)
}
mode='prop'
for(let [i,name] of ['terra-nova','volcanus','glacius','verdantis','nebulon'].entries())for(let size of 'abc'){
 let a=size==='a',b=size==='b',h=a?8:b?2.3:.52
 let stone=['61768c','403942','9adcf7','468776',S][i]
 for(let j=0;j<(a?10:b?7:6);j++){
 let angle=2.4*j,x=Math.sin(angle)*h*.23,z=Math.cos(angle)*h*.21,r=h*(.065+.065*rand()),l=h*(.43+rand()*.63)
 if(i===0){
 if(a||b){
 if(j<4)rock(stone,Math.sin(j)*h*.055,h*(.09+j*.206),0,h*(a?.33-j*.055:.39-j*.044),h*.208,h*(.28-j*.038),2,.16)
 else rock('45576b',x,h*.064,z,r*1.35,r*1.69,r)
 }else{
 rock(stone,x,.006,z,r*1.4,r,r)
 tube('7eb69a',x,.079,z,0,.023,.27,4,0,0,Math.sin(j)*.56)
 }
 }else if(i===1&&a||i===2&&!b){
 let c=i===1?j%2?stone:'514748':j%2?stone:'5eaddd'
 tube(c,x,(l-.31)/2,z,r*.8,r,l+.31,6)
 tube(i===2?'c9f4ff':'655352',x,l+r*.46,z,i===2?0:r*.7,r*.8,r,6)
 }else if(i<3){
 rock(i===2?'536779':stone,x,l*.18,z,r*2,l*.5,r*2)
 if(i===2)rock('e2f4ff',x,l*.536,z,r*1.97,l*.25,r*1.95)
 else if(b)tube('ff5611',x,l*.329,z,r*2.11,r*2.11,.058,7,.23,0,.17)
 }else if(i===3){
 if(a){
 if(!j){
 tube('745052',0,3,0,.655,1.24,6.7,9)
 rock('158b88',0,6.54,0,4.14,1.74,3.88,2,.12)
 tube('74e7bd',0,5.73,0,3.82,.85,1.23,14)
 }
 tube('623e52',x*.56,1,z*.56,.19,.614,3,6,-z*.31,0,x*.31)
 rock('ffd897',x*1.89,6.54,z*1.89,.34,.251,.34,0)
 }else if(b){
 for(let k=0;k<3;k++)tube(k===1?'58bf72':'16755a',x*(k+.42),.35+k*.4,z*(k+.42),k===2?0:.29,k?.29:.065,.78,5,.82*Math.cos(angle),0,-.82*Math.sin(angle))
 }else{
 tube('65987d',x,l*.32-.15,z,.017,.041,l*.64+.3,6)
 rock('55f9ce',x,l*.64,z,.102,.059,.102)
 }
 }else if(a){
 if(j<4)box(S,j%2?.55:-.55,3.52,j<2?.55:-.55,.18,7.7,.18)
 box(j%3?D:O,0,j*.76,0,1.48,.17,1.48)
 box(W,0,j*.76+.35,.57,.126,1.38,.128,0,0,j%2?1:-1)
 if(!j){
 tube(S,0,7.93,0,1.99,.432,.87,16,.65)
 tube(O,0,8.53,.52,.099,.14,2.29,8,.65)
 }
 }else if(b){
 if(!j)pad(S,0,.57,0,2.88,1.75,1.69)
 box(j===3?O:D,j*.419-1.257,.62,0,.149,1.84,1.79)
 box(W,j*.419-1.257,1.556,0,.121,.04,1.26)
 }else box(j%2?O:S,x,.02,z,.081,.56,.1,.62,0,j*.74)
 }
 if(i===3&&b)rock('236249',0,0,0,.48,.34,.48)
 if(!a&&!b&&i!==2)rock(i===4?D:stone,0,-.136,0,.22,.19,.2,0)
 await save('prop-'+name+'-'+size)
}
