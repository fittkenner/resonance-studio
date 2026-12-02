"""Cross-browser basic workflow and optional real separation smoke test."""
import io, json, os, pathlib, re, subprocess, time, urllib.request, wave
from playwright.sync_api import sync_playwright, expect
from browser import audio
ROOT=pathlib.Path(__file__).resolve().parent.parent
PORT=18766

def run():
    server=subprocess.Popen(['node','server.mjs'],cwd=ROOT,env={**os.environ,'HOST':'127.0.0.1','PORT':str(PORT)})
    try:
        for _ in range(80):
            try: urllib.request.urlopen(f'http://127.0.0.1:{PORT}/',timeout=1).close();break
            except OSError: time.sleep(.1)
        else: raise RuntimeError('server failed to start')
        with sync_playwright() as p:
            engine=os.environ.get('RESONANCE_BROWSER','chromium');options={'executable_path':os.environ['CHROMIUM_PATH']} if engine=='chromium' and os.environ.get('CHROMIUM_PATH') else {};browser=getattr(p,engine).launch(**options);page=browser.new_page(accept_downloads=True,viewport={'width':1280,'height':900});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(f'http://127.0.0.1:{PORT}/editor');expect(page.locator('#count')).to_have_text('0 editable notes')
            source=audio([220,261.626,329.628],.4,.2)
            page.locator('#upload').set_input_files({'name':'tones.wav','mimeType':'audio/wav','buffer':source})
            try: expect(page.locator('#count')).to_have_text('3 editable notes',timeout=30000)
            except AssertionError as exc: raise AssertionError('Audio import status: '+page.locator('#status').inner_text()+'; errors: '+repr(errors)) from exc
            # Performance tools change editable note data, not the source recording.
            with page.expect_download() as d: page.locator('#save').click()
            original_project=json.loads(pathlib.Path(d.value.path()).read_text())
            page.locator('.performanceTools summary').click();page.locator('#performanceMode').select_option('staccato');page.locator('#staccatoLength').fill('50');page.locator('#applyPerformance').click()
            expect(page.locator('#status')).to_contain_text('Performance applied')
            with page.expect_download() as d: page.locator('#save').click()
            shaped=json.loads(pathlib.Path(d.value.path()).read_text())
            assert len(shaped['tracks'][0]['notes'])==3
            for a,b in zip(original_project['tracks'][0]['notes'],shaped['tracks'][0]['notes']):
                assert a['pitch']==b['pitch'] and a['start']==b['start'] and b['duration']==max(.0625,a['duration']*.5)
            page.locator('#undo').click()
            with page.expect_download() as d: page.locator('#save').click()
            assert json.loads(pathlib.Path(d.value.path()).read_text())==original_project
            page.locator('#redo').click()
            with page.expect_download() as d: page.locator('#save').click()
            assert json.loads(pathlib.Path(d.value.path()).read_text())==shaped
            page.locator('#undo').click();page.locator('.performanceTools summary').click()
            # Track automation is a versioned editable curve, not a change to note pitches.
            page.locator('.automationTools summary').click();page.locator('#automationLane').select_option('pitch')
            page.locator('#automationBeat').fill('0');page.locator('#automationValue').fill('-1');page.locator('#automationAdd').click()
            page.locator('#automationBeat').fill('1');page.locator('#automationValue').fill('1');page.locator('#automationAdd').click()
            expect(page.locator('#automationGraph circle')).to_have_count(2)
            with page.expect_download() as d: page.locator('#save').click()
            automated=json.loads(pathlib.Path(d.value.path()).read_text());assert automated['version']==4 and automated['tracks'][0]['notes']==original_project['tracks'][0]['notes']
            assert automated['tracks'][0]['automation']['pitch']==[{'beat':0,'value':-1},{'beat':1,'value':1}]
            with page.expect_download() as d: page.locator('#saveSession').click()
            automation_session=pathlib.Path(d.value.path()).read_bytes();assert automation_session.endswith(source)
            page.locator('#undo').click();expect(page.locator('#automationGraph circle')).to_have_count(1)
            page.locator('#redo').click();expect(page.locator('#automationGraph circle')).to_have_count(2)
            page.locator('#loadSession').set_input_files({'name':'automation.resonance','mimeType':'application/octet-stream','buffer':automation_session})
            expect(page.locator('#status')).to_have_text('Full session loaded');expect(page.locator('#automationGraph circle')).to_have_count(2)
            page.locator('#automationClear').click();expect(page.locator('#automationGraph circle')).to_have_count(0);page.locator('.automationTools summary').click()
            # Expressive transcription uses actual fractional pitch estimates in the worker.
            detuned=audio([440*2**(.3/12)],1.0,.2)
            page.locator('#transcriptionEngine').select_option('expressive');page.locator('#upload').set_input_files({'name':'detuned.wav','mimeType':'audio/wav','buffer':detuned})
            expect(page.locator('#status')).to_contain_text('approximate pitch points',timeout=30000);expect(page.locator('#count')).to_have_text('1 editable notes')
            with page.expect_download() as d: page.locator('#save').click()
            expressed=json.loads(pathlib.Path(d.value.path()).read_text());assert expressed['version']==4 and expressed['tracks'][0]['notes'][0]['pitch']==69
            assert any(.2<q['value']<.4 for q in expressed['tracks'][0]['automation']['pitch'])
            page.locator('#undo').click();page.locator('#transcriptionEngine').select_option('fast');expect(page.locator('#count')).to_have_text('3 editable notes')
            # New source editor must leave original bytes and editable notes intact.
            page.locator('.sourceEditor summary').click();page.locator('#sourceInspect').click()
            expect(page.locator('#sourceWave')).to_be_visible(timeout=15000)
            page.locator('#sourceWave').scroll_into_view_if_needed();wave_box=page.locator('#sourceWave').bounding_box();assert wave_box
            page.mouse.move(wave_box['x']+wave_box['width']*.15,wave_box['y']+40);page.mouse.down();page.mouse.move(wave_box['x']+wave_box['width']*.75,wave_box['y']+40,steps=5);page.mouse.up()
            assert float(page.locator('#clipStart').input_value())>0
            page.locator('#clipStart').fill('0.2');page.locator('#clipEnd').fill('1');page.locator('#clipStretch').fill('125');page.locator('#clipPitch').fill('3');page.locator('#clipFadeIn').fill('0.02');page.locator('#clipFadeOut').fill('0.02');page.locator('#clipRender').click()
            expect(page.locator('#sourceEditStatus')).to_contain_text('Edited copy ready (1.000 s)',timeout=30000)
            expect(page.locator('#editedDownload')).to_be_visible();assert page.locator('#generationSource option[value=edited]').evaluate('(option) => !option.disabled')
            edited=page.locator('#editedDownload').evaluate('async a => Array.from(new Uint8Array(await (await fetch(a.href)).arrayBuffer()))')
            with wave.open(io.BytesIO(bytes(edited)),'rb') as w: assert w.getframerate()==44100 and w.getnframes()==44100 and any(w.readframes(w.getnframes()))
            expect(page.locator('#count')).to_have_text('3 editable notes');page.locator('.sourceEditor summary').click()
            with page.expect_download() as d: page.locator('#saveSession').click()
            session=pathlib.Path(d.value.path()).read_bytes();assert session.endswith(source)
            page.locator('#instrument').select_option('40');page.locator('#play').click();page.wait_for_timeout(100);page.locator('#stop').click()
            with page.expect_download() as d: page.locator('#export').click()
            assert pathlib.Path(d.value.path()).read_bytes()[:4]==b'MThd'
            page.locator('.exportEffects summary').click();page.locator('#eqLow').fill('3');page.locator('#eqMid').fill('-2');page.locator('#compression').select_option('4');page.locator('#delayMix').fill('15');page.locator('#reverbMix').fill('20')
            # Exercise real Web Audio nodes (not only the structural Node fixture).
            live=page.evaluate("""async()=>{const {createLiveEffects}=await import('/live-effects.mjs');const c=new OfflineAudioContext(2,44100,44100),g=createLiveEffects(c,{delay:.35,delayMs:250,reverb:.2,compression:2,lowDb:3}),b=c.createBuffer(2,4410,44100);for(let ch=0;ch<2;ch++){const x=b.getChannelData(ch);for(let i=0;i<x.length;i++)x[i]=.25*Math.sin(2*Math.PI*440*i/44100)}const s=c.createBufferSource();s.buffer=b;s.connect(g.input);s.start();const output=await c.startRendering(),x=output.getChannelData(0);let tail=0;for(let i=11025;i<22050;i++)tail+=x[i]**2;g.close();return {finite:x.every(Number.isFinite),tail}}""")
            assert live['finite'] and live['tail']>1e-5,live
            page.locator('#liveEffects').check();page.locator('#play').click();expect(page.locator('#status')).to_contain_text('Playing with live effects');page.locator('#eqLow').fill('4');page.locator('#eqLow').blur();page.locator('#stop').click();page.locator('#liveEffects').uncheck()
            page.locator('#fade').select_option('0.02');page.locator('#wav').click();expect(page.locator('#status')).to_have_text('WAV ready to save',timeout=30000)
            expect(page.locator('#renderedAudio')).to_be_visible()
            with page.expect_download(timeout=30000) as d: page.locator('#wavDownload').click()
            with wave.open(str(d.value.path()),'rb') as w: assert w.getnchannels()==2 and w.getframerate()==44100 and any(w.readframes(w.getnframes()))
            # Audition must expose the exact processed snapshot through the download link.
            exported=page.locator('#wavDownload').evaluate('async a => Array.from(new Uint8Array(await (await fetch(a.href)).arrayBuffer()))')
            page.locator('#audition').click();expect(page.locator('#status')).to_contain_text(re.compile('Playing processed mix|Processed mix ready'),timeout=30000)
            assert page.locator('#renderedAudio').get_attribute('src')==page.locator('#wavDownload').get_attribute('href')
            auditioned=page.locator('#wavDownload').evaluate('async a => Array.from(new Uint8Array(await (await fetch(a.href)).arrayBuffer()))')
            with wave.open(io.BytesIO(bytes(auditioned)),'rb') as w: assert w.getnframes()>0 and w.getnchannels()==2
            # WebAudio rendering can differ by a sample across contexts; the same
            # current Blob is always the one played and downloaded.
            assert len(auditioned)==len(exported)
            page.locator('#stop').click();assert page.locator('#renderedAudio').evaluate('a=>a.paused')
            page.locator('#resetEffects').click();expect(page.locator('#eqLow')).to_have_value('0');expect(page.locator('#compression')).to_have_value('1');page.locator('.exportEffects summary').click()
            if os.environ.get('RESONANCE_DEMUCS_PYTHON'):
                expect(page.locator('#separationStatus')).to_contain_text('Local separation ready',timeout=150000)
                page.locator('#separateFile').set_input_files({'name':'mix.wav','mimeType':'audio/wav','buffer':source});expect(page.locator('#separationStatus')).to_contain_text('Four stems ready',timeout=330000)
                expect(page.locator('#stemResults audio')).to_have_count(4);assert page.locator('#count').inner_text()=='3 editable notes'
                for name in ['vocals','drums','bass','other']:
                    with page.expect_download() as d: page.get_by_text('Save '+name+' WAV',exact=True).click()
                    with wave.open(str(d.value.path()),'rb') as w: assert w.getnchannels()==2 and w.getframerate()==44100 and w.getnframes()>0
                print('PASS: actual separation browser workflow (synthetic input)')
            # New local composer and recovery browser regression. No real model required.
            expect(page.locator('#recoveryToggle')).to_be_enabled(timeout=10000)
            page.locator('#recoveryToggle').check();expect(page.locator('#recoveryStatus')).to_contain_text('snapshot saved',timeout=10000)
            page.locator('#suggestKey').click();expect(page.locator('#status')).to_contain_text('Original notes unchanged')
            page.locator('#composerStyle').select_option('pop');page.locator('#compose').click()
            expect(page.locator('#trackCount')).to_have_text('5 / 8 tracks');expect(page.locator('#count')).to_have_text('3 editable notes')
            with page.expect_download() as d: page.locator('#save').click()
            composed=json.loads(pathlib.Path(d.value.path()).read_text());assert len(composed['tracks'])==5 and len(composed['tracks'][0]['notes'])==3
            # Wait for the committed storage transaction, not a stale status message.
            page.wait_for_function("async ()=>{const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('resonance-recovery',1);r.onsuccess=()=>resolve(r.result);r.onerror=reject});try{return await new Promise((resolve,reject)=>{const r=db.transaction('drafts').objectStore('drafts').get('latest-notes');r.onsuccess=()=>resolve(r.result?.project?.tracks?.length===5);r.onerror=reject})}finally{db.close()}}",timeout=10000)
            page.reload();expect(page.locator('#recoveryRestore')).to_be_enabled(timeout=10000);expect(page.locator('#count')).to_have_text('0 editable notes')
            page.locator('#recoveryRestore').click();expect(page.locator('#trackCount')).to_have_text('5 / 8 tracks');expect(page.locator('#count')).to_have_text('3 editable notes');expect(page.locator('#recoveryToggle')).to_be_checked();expect(page.locator('#source')).to_be_hidden();assert page.locator('#generationSource option[value=edited]').evaluate('(option) => option.disabled')
            with page.expect_download() as d: page.locator('#save').click()
            assert json.loads(pathlib.Path(d.value.path()).read_text())==composed
            page.locator('#recoveryForget').click();expect(page.locator('#recoveryStatus')).to_contain_text('deleted');expect(page.locator('#recoveryToggle')).not_to_be_checked()
            page.reload();expect(page.locator('#recoveryToggle')).to_be_enabled(timeout=10000);expect(page.locator('#recoveryRestore')).to_be_disabled()
            assert not errors,errors;browser.close();print('PASS: '+engine+' basic import, editable notes, session, MIDI, stereo WAV, composer and local recovery')
    finally: server.terminate();server.wait(timeout=10)
if __name__=='__main__': run()
