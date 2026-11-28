import io, json, math, struct, wave, tempfile, pathlib, subprocess, time, urllib.request, os
from playwright.sync_api import sync_playwright, expect
ROOT=pathlib.Path(__file__).resolve().parent.parent
PORT=18765

def audio(pitches, duration=.4, rest=.2):
    buf=io.BytesIO()
    with wave.open(buf,'wb') as w:
        w.setparams((1,2,16000,0,'NONE','not compressed'))
        for p in pitches:
            w.writeframes(b''.join(struct.pack('<h',round(10000*math.sin(2*math.pi*p*i/16000))) for i in range(round(duration*16000))))
            w.writeframes(bytes(round(rest*16000)*2))
    return buf.getvalue()

def run():
    env={**os.environ,'PORT':str(PORT)}
    server=subprocess.Popen(['node','server.mjs'],cwd=ROOT,env=env)
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(f'http://127.0.0.1:{PORT}/',timeout=1).close();break
            except OSError: time.sleep(.1)
        else: raise RuntimeError('Server did not start')
        with sync_playwright() as p:
            browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH') or (str(pathlib.Path('/usr/bin/chromium')) if pathlib.Path('/usr/bin/chromium').exists() else None),args=['--no-sandbox','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream'])
            page=browser.new_page(viewport={'width':1280,'height':900},accept_downloads=True,permissions=['microphone'])
            errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(f'http://127.0.0.1:{PORT}/')
            expect(page.locator('#count')).to_have_text('0 editable notes')
            expect(page.locator('#play')).to_be_disabled()
            print('PASS: initial controls')
            recording=audio([220,261.626,329.628])
            page.locator('#upload').set_input_files({'name':'melody.wav','mimeType':'audio/wav','buffer':recording})
            expect(page.locator('#status')).to_contain_text('Detected 3 notes',timeout=15000)
            expect(page.locator('#count')).to_have_text('3 editable notes')
            expect(page.locator('#source')).to_be_visible()
            with page.expect_download() as d: page.locator('#sourceSave').click()
            assert pathlib.Path(d.value.path()).read_bytes()==recording
            print('PASS: actual WAV import, worker transcription, original preservation')
            with page.expect_download() as d: page.locator('#save').click()
            project=json.loads(pathlib.Path(d.value.path()).read_bytes());assert [n['pitch'] for n in project['notes']]==[57,60,64]
            # Select a non-grid-aligned note through the canvas, edit it, and drag back to initial point.
            def point(n,delta=.06):
                return page.locator('canvas').evaluate('(c, n) => {const r=c.getBoundingClientRect(),s=document.querySelector("#roll");return {x:r.left+55+n.start*80-s.scrollLeft,y:r.top+(127-n.pitch)*22+11-s.scrollTop}}',{**n,'start':n['start']+delta})
            n=project['notes'][1];a=point(n);page.mouse.click(a['x'],a['y']);expect(page.locator('#pitch')).to_have_value('60')
            page.mouse.move(a['x'],a['y']);page.mouse.down();page.mouse.move(a['x']+40,a['y']-44);page.mouse.move(a['x'],a['y']);page.mouse.up();expect(page.locator('#pitch')).to_have_value('60');assert abs(float(page.locator('#start').input_value())-n['start'])<1e-8
            page.locator('#pitch').fill('62');page.locator('#apply').click();expect(page.locator('#pitch')).to_have_value('62')
            page.locator('#delete').click();expect(page.locator('#count')).to_have_text('2 editable notes');page.locator('#undo').click();expect(page.locator('#count')).to_have_text('3 editable notes')
            print('PASS: canvas selection, relative drag, edit, delete, undo')
            page.locator('#instrument').select_option('40');page.locator('#play').click();page.wait_for_timeout(200);page.locator('#stop').click()
            with page.expect_download() as d: page.locator('#export').click()
            midi=pathlib.Path(d.value.path()).read_bytes();assert midi[:4]==b'MThd' and bytes([0xc0,40]) in midi
            with page.expect_download(timeout=15000) as d: page.locator('#wav').click()
            with wave.open(str(d.value.path()),'rb') as w:
                assert w.getframerate()==44100 and w.getnchannels()==1 and w.getnframes()>10000
                frames=w.readframes(w.getnframes());assert any(frames)
            print('PASS: preview playback, instrument selection, MIDI and rendered WAV exports')
            page.locator('#bpm').fill('140');page.locator('#bpm').press('Tab');page.locator('#load').set_input_files({'name':'project.json','mimeType':'application/json','buffer':json.dumps(project).encode()});expect(page.locator('#status')).to_have_text('Project loaded');expect(page.locator('#bpm')).to_have_value('120');page.locator('#undo').click();expect(page.locator('#bpm')).to_have_value('140');expect(page.locator('#instrument')).to_have_value('40')
            page.locator('#load').set_input_files({'name':'bad.json','mimeType':'application/json','buffer':b'{"version":1,"bpm":120,"instrument":0,"notes":[null]}'});expect(page.locator('#status')).to_have_text('Invalid project');expect(page.locator('#count')).to_have_text('3 editable notes')
            print('PASS: project restoration, undo metadata, invalid input rejection')
            page.locator('#upload').set_input_files({'name':'silent.wav','mimeType':'audio/wav','buffer':audio([0])});expect(page.locator('#status')).to_contain_text('No clear pitches detected');expect(page.locator('#count')).to_have_text('3 editable notes')
            page.locator('#record').click();expect(page.locator('#record')).to_have_text('Stop recording');page.wait_for_timeout(700);page.locator('#record').click();expect(page.locator('#record')).to_have_text('Record microphone');expect(page.locator('#record')).to_be_enabled(timeout=15000)
            print('PASS: silent recording handling and simulated microphone lifecycle')
            assert not errors,errors
            print('PASS: no uncaught page errors')
            browser.close()
    finally:
        server.terminate();server.wait(timeout=5)
if __name__=='__main__': run()
