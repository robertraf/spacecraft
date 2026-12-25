from PIL import Image
from scipy.ndimage import map_coordinates
import numpy as n
from pathlib import Path
rng=n.random.default_rng(99)
names='terra-nova volcanus glacius verdantis nebulon'.split()
def save(key,a,limit):
 p=Path('public/assets/textures/'+key+'.webp')
 if not key.startswith("ground"):
  a[:,0]=a[:,-1]=(a[:,0].astype(float)+a[:,-1])/2
 im=Image.fromarray(n.uint8(a.clip(0,255)))
 for q in range(94,0,-6):
  im.save(p,quality=q)
  if p.stat().st_size<limit*1000:return
 raise ValueError(key)
atlas=Image.open(Path(__file__).with_name('atlas.png')).convert('RGB')
s=atlas.width//2
for i,name in enumerate(names[:4]):
 x,y=i%2*s,i//2*s
 a=n.array(atlas.crop((x+5,y+5,x+s-5,y+s-5)).resize((1152,1152)),float)
 for j in range(2):
  t=n.linspace(0,1,128)[:,None,None]
  a[:128]=a[:128]*t+a[-128:]*(1-t)
  a=a[:1024].transpose(1,0,2).copy()
 save('ground-'+name,a,400)
y,x=n.indices((1024,1024))
u,v=x%256,y%128
d=n.minimum(abs(u-128),128)
e=n.minimum(128-d,64-abs(v-64))
a=65+rng.normal(0,6,x.shape)+rng.random((8,4))[y//128,x//256]*17
a[e<4]=23;a[e==4]=124
a[((d-112)**2+(abs(v-64)-48)**2)<18]=30
a[(v>53)&(v<74)&(u>48)&(u<113)&(u%10<6)]=31
a+=rng.exponential(10,(1024,1))
save('ground-nebulon',a[...,None]*[.79,.85,1],400)
def sphere(h):
 lat,lon=n.indices((h,h*2),dtype='f')*n.pi/h
 return n.stack([n.sin(lat)*n.cos(lon),n.sin(lat)*n.sin(lon),n.cos(lat)])
def terrain(c,f):
 a=0
 grid=rng.normal(size=(96,)*3).astype('f')
 for i in range(9):
  a=a+map_coordinates(grid,c*(f*2**i),order=1,mode='grid-wrap')*.64**i
 return a
c=sphere(1024)
for i,pal in enumerate(['041833 124273 2398ae b6cdac 697d74 efefec','140f19 302027 48272a ff5a0b ffc960','153555 3987ae aaeaff eafaff ffffff','092745 0c777a 226046 70aa45 e3d492','0d0923 201838 463265 796294 d9bfff']):
 t=terrain(c,3+i)
 if i==1:t=2-abs(t)*8
 if i==4:
  g=n.abs(c*75%1-.5).min(0)
  t=t*.65-.6+(g<.035)*.75+(g<.012)*(rng.random(t.shape)>.65)*2
 colors=[bytes.fromhex(k) for k in pal.split()]
 a=n.stack([n.interp(t,n.linspace(-2,2,len(ch)),ch) for ch in zip(*colors)],-1)
 if i in (0,3):a+=n.maximum(terrain(c,9)-.67,0)[...,None]*83
 save('planet-'+names[i],a,500)
 # Half size, for the discs in a planet's sky. Averaged in linear light, like the graphics card does.
 small=(n.clip(a,0,255)**2.2).reshape(512,2,1024,2,3).mean((1,3))**(1/2.2)
 save('sky-'+names[i],small,150)
sky=Image.new('RGB',(4096,2048))
for j,c in enumerate(n.array_split(sphere(2048),8,axis=1)):
 # reuse same noise volume across strips
 rng=n.random.default_rng(542)
 t=terrain(c,6)
 b=n.exp(-((c[2]+.42*c[0]+.04*t)/.19)**2)
 a=[3,4,10]+(b*n.maximum(.05,1+t))[...,None]*[15,13,24]+n.maximum(t-1,0)[...,None]*[6,14,17]
 r=n.random.default_rng(j).random(t.shape)
 a+=(r**(600/(.4+b)*1/n.maximum(.001,n.sqrt(1-c[2]**2))))[...,None]*235
 sky.paste(Image.fromarray(n.uint8(a.clip(0,255))),(0,j*256))
save('space',n.array(sky),1500)
