"""Run after build.py. Optional argument is a spectrogram PNG destination."""
from build import *
import sys
assert json.loads((out/'manifest.json').read_text())==manifest()
assert {p.name for p in out.iterdir()}=={'manifest.json'}|{k+'.mp3' for k in (*loops,*shots)}
assert sum(p.stat().st_size for p in out.iterdir())<=9000000
errors=[]
plots=[]
for k,d in {**loops,**shots}.items():
    path=out/(k+'.mp3')
    loop=k in loops
    meta=json.loads(subprocess.check_output(['ffprobe','-v','error','-show_streams','-of','json',path]))['streams'][0]
    assert (meta['codec_name'],meta['sample_rate'],meta['channels'],int(meta['bit_rate']))==('mp3','44100',1+loop,128000 if loop else 96000)
    x=np.frombuffer(subprocess.check_output(['ffmpeg','-v','error','-i',path,'-f','f32le','-']),'<f4').reshape(-1,1+loop)
    expected=round((d+loop)*R)
    assert abs(len(x)-expected)<44 and np.isfinite(x).all() and x.std()>.001,k
    x=x[:expected]
    peak=20*np.log10(max(abs(s.resample_poly(ch,4,1)).max() for ch in x.T))
    loud=meter.integrated_loudness(np.pad(x,((0,max(0,R//2-len(x))),(0,0))))
    dc=abs(x.mean(axis=0)).max()
    print(f'{k:22} {len(x)/R:5.2f}s {path.stat().st_size:7} B {peak:5.1f} dBTP {loud:5.1f} LUFS',flush=True)
    if peak> -1 or dc>.001 or not -42<loud<-7: errors.append((k,'level',dc))
    if loop:
        if abs(loud-target(k))>1: errors.append((k,'loudness'))
        a,b=R//2,len(x)-R//2
        for ch in x.T:
            local=np.diff(np.r_[ch[b-2205:b],ch[a:a+2205]])
            if abs(local[2204])>np.max(np.abs(np.delete(local,2204))): errors.append((k,'splice'))
            for p,q in [(ch[:a],ch[b-a:b]),(ch[b:],ch[a:2*a])]:
                if np.corrcoef(p,q)[0,1]<.98: errors.append((k,'wrap'))
        if k.startswith('ambience'): plots.append((k,x[:,0]))
    else:
        if abs(peak-(-9 if k.startswith('step') else -3))>2 or abs(x[:441]).max()<.01 or abs(x[-88:]).max()>.005: errors.append((k,'envelope',abs(x[-88:]).max()))
if len(sys.argv)>1:
    import matplotlib
    matplotlib.use('Agg')
    import matplotlib.pyplot as plt
    fig,axes=plt.subplots(3,2,figsize=(10,6),layout='constrained')
    for ax,(k,ch) in zip(axes.flat,plots):
        f,t,z=s.spectrogram(ch,R,nperseg=4096,noverlap=3072)
        ax.pcolormesh(t,f[:400],10*np.log10(z[:400]+1e-14),vmin=-95,vmax=-45,cmap='magma',shading='auto')
        ax.set(yscale='log',ylim=(32,4200),title=k)
    fig.savefig(sys.argv[1])
assert not errors,errors
