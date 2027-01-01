"""Deterministic procedural score and foley. Requires ffmpeg with libmp3lame."""
from pathlib import Path
import json, subprocess
import numpy as np
from scipy import signal as s
import pyloudnorm as pyln

R=44100
out=Path(__file__).resolve().parents[2]/'public/assets/audio'
loops=dict.fromkeys(['ambience-'+p for p in 'terra-nova volcanus glacius verdantis nebulon space'.split()],24.)
loops.update({'music-surface':56.,'music-space':60.,'engine':4.,'jetpack':3.,'laser':2.,'drill':2.})
shots=dict(zip('step-1 step-2 step-3 step-4 jump land hit ore-break pickup pickup-rare empty denied hazard-quake hazard-eruption hazard-blizzard hazard-spores hazard-void-rift hatch takeoff touchdown entry warp target ui-open ui-close blaster enemy-blaster explosion hull-hit'.split(),
[.22,.27,.19,.25,.52,.73,.49,1.12,.73,1.42,.38,.51,2.6,2.9,2.7,2.6,2.95,1.48,4,2.1,3,2.55,.59,.35,.39,.3,.42,1.6,.95]))
meter=pyln.Meter(R)
def target(k):
    return -26 if k.startswith('ambience') else -24 if k.startswith('music') else -20

def time(d): return np.arange(round(R*d))/R
def sin(x): return np.sin(2*np.pi*x)
def band(t,a,b):
    x=rng.normal(size=len(t))
    y=s.sosfilt(s.butter(3,[a,b],'band',fs=R,output='sos'),np.r_[x[-R:],x])[-len(t):]
    return y/y.std()
def tone(t,f,g): return sin(f*t+(g-f)*t*t/(2*(t[-1]+1/R)))
def env(t,attack,decay): return -np.expm1(-t/attack)*np.exp(-t/decay)
def add(x,y,start):
    i=round(start*R)%len(x)
    n=min(len(x)-i,len(y))
    x[i:i+n]+=y[:n]
    x[:len(y)-n]+=y[n:]
def note(x,start,d,f,g,v,attack=.005,texture=0):
    t=time(d)
    y=tone(t,f,g)+.29*tone(t,2.003*f,2.003*g)+.13*tone(t,3.08*f,3.08*g)
    if texture: y+=texture*band(t,max(32,f*.43),min(9000,f*3))
    add(x,v*y*env(t,attack,d/5)*np.minimum(1,(d-t)*40),start)
def room(x,d,wet,loop):
    t=time(d)
    h=band(t,130,2900)*env(t,.028,d/7)
    h[:600]=0
    y=s.fftconvolve(x,h/np.linalg.norm(h))
    if loop: y[:len(h)-1]+=y[len(x):]
    return x+wet*y[:len(x)]

def bed(k,d):
    t=time(d)
    def osc(f,mod=0): return sin(round(f*d)*t/d+mod)
    def wind(a,b,n): return band(t,a,b)*(.74+.23*osc(n/d)+.16*osc((n+2)/d,.35))
    x=np.zeros_like(t)
    u=rng.uniform
    if k.endswith('terra-nova'):
        x=wind(95,480,2)+.26*wind(550,1550,3)+.48*osc(73.4,.2*osc(.2))+.19*osc(110)
        for i in range(5): note(x,u(0,d),2,365+i*14,335+i*14,.22,.3,.35)
    elif k.endswith('volcanus'):
        x=wind(35,116,4)+.34*wind(150,450,6)+.078*wind(1100,3600,7)
        for i in range(240):
            f=u(85,310) if i<90 else u(600,2600)
            note(x,u(0,d),u(.07,.31) if i<90 else .036,f,f*1.9,u(.4,2) if i<90 else .24,.002,.65)
    elif k.endswith('glacius'):
        x=wind(330,780,2)+.45*wind(1050,2450,4)+.74*wind(130,270,3)
        for i in range(17):
            f=rng.choice([554,659,831,988,1318])*u(.995,1.005)
            note(x,u(0,d),u(2,6),f,f*.994,u(.25,.72),.28)
    elif k.endswith('verdantis'):
        x=wind(155,590,3)+.27*wind(900,3000,5)+.12*wind(3100,3900,7)*(1+.6*osc(15))
        for i in range(26):
            f=u(620,1220) if i<8 else u(1820,2900)
            a=u(0,d)
            for j in range(rng.integers(2,6)):
                note(x,a+j*.148,.38 if i<8 else .095,f,f*(1.37-.12*j),.83 if i<8 else .32,.018,.09)
    elif k.endswith('nebulon'):
        x=.62*osc(60)+.32*osc(120,.18*osc(.25))+.15*osc(240)+.49*wind(70,210,3)+.09*wind(440,1200,8)
        for a,f in [(2,87),(11,134),(18,67)]:
            for r in [1,1.47,2.63,4.16]: note(x,a,5,f*r,f*r*.78,1/r,.43,.19)
    elif k=='ambience-space':
        x=wind(48,130,2)+.36*wind(220,715,3)+.09*wind(850,1800,4)+.69*osc(49)+.39*osc(73.5,.3*osc(.16))
    elif k.startswith('music'):
        space=k.endswith('space')
        root=65.406 if space else 73.416
        chords=[[0,7,14,15],[8,15,19,26],[3,10,17,24],[5,12,19,22]] if space else [[0,7,14,19],[-3,4,12,16],[-5,2,11,14],[-7,0,7,16]]
        for i,ch in enumerate(chords):
            a=i*d/4
            q=time(d*.39)
            for j,p in enumerate(ch):
                f=root*2**(p/12)
                y=sum(sin(f*r*q+.045*sin(q*.13+j)) for r in [.997,1.003,2.001])
                add(x,.21*y*np.sin(np.pi*q/(d*.39))**2,a+j*.39)
            for offset,p in zip([2.1,4.55,9.4,10.7],[[2,1,3,2],[1,3,2],[3,2,0,1],[2,1]][i]):
                f=root*2**(ch[p]/12)*2
                note(x,a+offset,8,f*1.002,f,.49,.032,.017)
                note(x,a+offset,1.3,f*2.71,f*2.71,.066,.012)
        return x
    elif k=='engine':
        x=wind(38,165,1)+.52*osc(54,.12*osc(5))+.3*osc(108)+.38*wind(230,780,2)+.11*wind(780,2100,3)
    elif k=='jetpack':
        x=wind(125,620,2)+.46*wind(890,3400,3)+.6*wind(58,170,1)+.26*osc(187,.6*osc(12))
    elif k=='laser':
        x=.65*osc(196,.18*osc(392)+.13*osc(7))+.27*osc(294)+.42*wind(340,1100,3)*(1+.47*osc(21))+.32*wind(80,260,1)
    else:
        x=(wind(100,715,1)+.24*wind(900,2600,2))*(1+.65*osc(34))+.69*osc(102,.26*osc(68))+.32*osc(408)
    return x

def stereo(k,d):
    x=bed(k,d)
    music=k.startswith('music')
    return np.stack([room(x+(.008 if music else .15)*band(time(d),160,800),4 if music else min(1.4,d/2),.58 if music else .33,True) for _ in range(2)],axis=1)

def render(k,d):
    global rng
    rng=np.random.default_rng(701+list({**loops,**shots}).index(k))
    loop=k in loops
    x=stereo(k,d) if loop else shot(k,d)
    x-=x.mean(axis=0)
    if loop:
        x*=10**((target(k)-meter.integrated_loudness(x))/20)
        x=np.pad(x,((R//2,R//2),(0,0)),mode='wrap')
    else:
        x*=10**(( -9 if k.startswith('step') else -3.4)/20)/abs(x).max()
    subprocess.run(['ffmpeg','-loglevel','error','-y','-f','f32le','-ar',str(R),'-ac',str(x.ndim),'-i','-','-b:a','128k' if loop else '96k',str(out/(k+'.mp3'))],input=x.astype('<f4').tobytes(),check=True)
    print(k,abs(x).max(),flush=True)

def shot(k,d):
    t=time(d)
    x=np.zeros_like(t)
    u=rng.uniform
    def puff(a,l,lo,hi,v,rise=.002):
        q=time(l)
        add(x,band(q,lo,hi)*env(q,rise,l/5)*np.minimum(1,(l-q)*70)*v,a)
    def ring(f,g,v=1,a=0,l=None,r=.002): note(x,a,l or d-a,f,g,v,r)
    def debris(n,scale):
        for _ in range(n):
            a=u(.01,.69*d)
            f=u(360,3100)
            note(x,a,u(.03,.22)*scale,f,.72*f,u(.17,.68)*(1-a/d),.001,.9)
    if k.startswith('step'):
        i=int(k[-1])-1
        ring([131,103,152,119][i],51,1,0,d*.76)
        puff(0,d*.8,72,310,.74)
        puff([.047,.085,.021,.063][i],d*.54,530,2400,.39)
        debris([11,19,7,15][i],.2)
    elif k in ('jump','land'):
        jump=k=='jump'
        ring(87 if jump else 136,192 if jump else 31,.82)
        puff(0,d,70,340,1)
        puff(.045,d*.8,460,2150,.54,.055 if jump else .002)
        if not jump: debris(25,.65)
    elif k in ('hit','ore-break'):
        puff(0,.13,240,3800,.77)
        ring(211,83,1.5)
        for f in [713,1147,1856]: ring(f,f*.985,.44,0,.36)
        if k=='ore-break':
            puff(.08,.94,60,570,.96)
            debris(87,1.3)
    elif k in ('pickup','pickup-rare','empty','denied','target','ui-open','ui-close'):
        seq={'pickup':[392,587,784],'pickup-rare':[330,494,659,988,1318],'empty':[237,178],'denied':[171,127],'target':[330,495],'ui-open':[262,392],'ui-close':[392,262]}[k]
        puff(0,.13,160,1060,.42)
        for i,f in enumerate(seq):
            a=i*d*.115
            ring(f*1.014,f,.85,a,d-a,.007)
            ring(f*.502,f*.488,.55,a,(d-a)*.62)
        if k=='denied': puff(.05,.38,88,245,.55)
    elif k.endswith('blaster'):
        enemy=k.startswith('enemy')
        f,g=(520,90) if enemy else (1480,210)
        q=f*np.exp(-t*(9 if enemy else 16))+g
        x+=np.sin(2*np.pi*np.cumsum(q)/R+.8*sin(q*.5*t))*env(t,.002,d/4)
        puff(0,.07,900,4800,.5)
        ring(132,58,.7,0,d*.7)
    elif k in ('explosion','hull-hit'):
        hull=k=='hull-hit'
        puff(0,d,45,260,1.5)
        puff(0,d*.6,300,2600,.8)
        ring(118,31,1.6)
        debris(28 if hull else 60,1.2)
        if hull:
            for f in [211,347,563]: ring(f,f*.97,.6,0,.7)
    elif k=='hatch':
        for a in [0,.98]:
            puff(a,.26,78,420,1)
            ring(154,72,.9,a,.36)
        puff(.07,.91,720,4200,.55,.05)
        ring(245,114,.48,.11,.94,.1)
    elif k in ('hazard-spores','hazard-void-rift','hazard-blizzard'):
        ice=k.endswith('blizzard')
        void=k.endswith('rift')
        puff(0,d,46,238,.65)
        puff(.001,d*.98,350,2450 if ice else 970,.85,.33)
        for i in range(32):
            a=u(0,1.65)
            f=u(61,267) if void else u(390,1480)
            ring(f,f*(.21 if void else 1.31 if ice else 2.12),.39,a,u(.36,1.01),.071)
        if void: ring(247,37,1,.29,2.4,.23)
    else:
        f,g,a={'hazard-quake':(77,39,.57),'hazard-eruption':(115,43,.27),'takeoff':(54,267,1.35),'touchdown':(161,46,.68),'entry':(179,71,1.12),'warp':(86,810,1.48)}[k]
        puff(0,d,42,187,.59)
        ring(f,g,.95,0,d,.15)
        x+=tone(t,f,g)*np.minimum(t/a,1)**2*np.exp(-np.maximum(t-a,0)*5)*.68
        puff(a,d-a,38,224,1.58,.025)
        puff(a,d-a,274,2050,.18 if k.endswith('quake') else .67,.034)
        ring(98,32,1.42,a)
        if k.startswith('hazard'): debris(65,1.6)
        if k=='touchdown': puff(a,.25,270,1350,.78)
        if k=='entry': puff(.01,2.85,240,2570,1,.4)
        if k=='warp': ring(630,69,.71,a,.71)
    x=room(x,min(d,.92),.27,False)
    x=s.sosfilt(s.butter(2,32,'highpass',fs=R,output='sos'),x)
    return x*np.minimum(1,(d-t)/(.12*d))**2

def manifest():
    return {'loops':{k:dict(file=k+'.mp3',length=d) for k,d in loops.items()},'shots':{k:dict(file=k+'.mp3') for k in shots}}
if __name__=='__main__':
    out.mkdir(parents=True,exist_ok=True)
    for k,d in {**loops,**shots}.items(): render(k,d)
    (out/'manifest.json').write_text(json.dumps(manifest(),indent=2)+'\n')
