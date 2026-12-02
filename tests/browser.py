import io, json, math, struct, wave, tempfile, pathlib, subprocess, time, urllib.request, os, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright, expect, TimeoutError as PlaywrightTimeout
import base64
from email.parser import BytesParser
from email.policy import default as email_policy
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
    # Deliberately synthetic protocol fixture, not a real generation model.
    ace=None
    if os.environ.get('RESONANCE_TEST_ACE')=='1':
        fixture=audio([440],.2,.1)
        class Fixture(BaseHTTPRequestHandler):
            def log_message(self,*args): pass
            def reply(self,data,kind='application/json'):
                self.send_response(200);self.send_header('Content-Type',kind);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
            def do_POST(self):
                raw=self.rfile.read(int(self.headers['Content-Length']))
                if self.headers['Content-Type'].startswith('multipart/form-data'):
                    message=BytesParser(policy=email_policy).parsebytes(('Content-Type: '+self.headers['Content-Type']+'\r\nMIME-Version: 1.0\r\n\r\n').encode()+raw)
                    payload={}
                    for part in message.iter_parts():
                        name=part.get_param('name',header='content-disposition')
                        if name=='src_audio':
                            assert part.get_filename()=='source.wav'
                            with wave.open(io.BytesIO(part.get_payload(decode=True)),'rb') as w:
                                assert w.getnchannels()==2 and w.getframerate()==44100 and 10 <= w.getnframes()/44100 <= 30
                            payload[name]=True
                        else: payload[name]=part.get_payload(decode=True).decode()
                    assert payload.get('src_audio') and 'src_audio_path' not in payload
                    if payload['task_type']=='cover': assert payload['audio_cover_strength']=='0.9' and payload['seed']=='42'
                    elif payload['task_type']=='repaint': assert payload['repainting_start']=='2' and payload['repainting_end']=='4' and payload['chunk_mask_mode']=='explicit'
                    else: raise AssertionError('unexpected source-conditioned task')
                else: payload=json.loads(raw)
                if self.path=='/release_task':
                    assert payload['prompt']=='Protocol fixture' and payload['audio_format']=='wav'
                    data={'task_id':'browser-fixture'}
                elif self.path=='/query_result':
                    assert payload['task_id_list']==['browser-fixture']
                    data=[{'task_id':'browser-fixture','status':1,'result':json.dumps([{'file':'/v1/audio?path=test.wav'}])}]
                else: self.send_error(404);return
                self.reply(json.dumps({'code':200,'error':None,'data':data}).encode())
            def do_GET(self):
                if self.path!='/v1/audio?path=test.wav':self.send_error(404);return
                self.reply(fixture,'audio/wav')
        ace=ThreadingHTTPServer(('127.0.0.1',0),Fixture);threading.Thread(target=ace.serve_forever,daemon=True).start()
        env['RESONANCE_ACE_URL']='http://127.0.0.1:'+str(ace.server_address[1])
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
            page.goto(f'http://127.0.0.1:{PORT}/editor')
            expect(page.locator('#count')).to_have_text('0 editable notes')
            expect(page.locator('#play')).to_be_disabled()
            expect(page.locator('#instrument option')).to_have_count(128)
            if os.environ.get('RESONANCE_SOUNDFONT'):
                expect(page.locator('#engineStatus')).to_contain_text('Sampled engine ready',timeout=30000)
                assert page.locator('#soundEngine option[value=sampled]').evaluate('(option) => option.disabled') is False
            else:
                expect(page.locator('#engineStatus')).to_contain_text('Sampled engine unavailable',timeout=30000)
                assert page.locator('#soundEngine option[value=sampled]').evaluate('(option) => option.disabled') is True
            if os.environ.get('RESONANCE_ML_PYTHON'):
                expect(page.locator('#transcriptionStatus')).to_contain_text('Neural engine ready',timeout=120000)
                assert page.locator('#transcriptionEngine option[value=neural]').evaluate('(option) => option.disabled') is False
            else:
                expect(page.locator('#transcriptionStatus')).to_contain_text('Neural engine unavailable')
                assert page.locator('#transcriptionEngine option[value=neural]').evaluate('(option) => option.disabled') is True
            expect(page.locator('#transcriptionEngine')).to_have_value('fast')
            print('PASS: initial controls and 128-program instrument catalog')
            def save_rendered():
                # Validate the actual Blob and save it using the browser, not a fake download.
                link=page.locator('#wavDownload');expect(link).to_be_visible()
                encoded=link.evaluate('async a => {const b = new Uint8Array(await (await fetch(a.href)).arrayBuffer());let s = "";for (let i=0;i<b.length;i+=8192)s+=String.fromCharCode(...b.subarray(i,i+8192));return btoa(s)}')
                expected=base64.b64decode(encoded)
                assert expected[:4]==b'RIFF' and len(expected)>44
                for attempt in range(2):
                    try:
                        with page.expect_download(timeout=15000) as event: link.click()
                        actual=pathlib.Path(event.value.path()).read_bytes();assert actual==expected
                        return event.value
                    except PlaywrightTimeout:
                        print('WARN: Chromium did not deliver the download event; retrying the same persistent link',flush=True)
                raise AssertionError('WAV download event missing after two real clicks; rendered Blob remains readable')

            recording=audio([220,261.626,329.628])
            page.locator('#upload').set_input_files({'name':'melody.wav','mimeType':'audio/wav','buffer':recording})
            expect(page.locator('#status')).to_contain_text('Detected 3 notes',timeout=15000)
            expect(page.locator('#count')).to_have_text('3 editable notes')
            expect(page.locator('#source')).to_be_visible()
            with page.expect_download() as d: page.locator('#sourceSave').click()
            assert pathlib.Path(d.value.path()).read_bytes()==recording
            # Full session contains source bytes and validated project; corrupt input must not change state.
            with page.expect_download() as d: page.locator('#saveSession').click()
            session_bytes=pathlib.Path(d.value.path()).read_bytes();assert session_bytes[:8]==b'RSNSESS1' and session_bytes.endswith(recording)
            corrupted=session_bytes[:-1]+bytes([session_bytes[-1]^1]);page.locator('#loadSession').set_input_files({'name':'bad.resonance','mimeType':'application/octet-stream','buffer':corrupted})
            expect(page.locator('#status')).to_have_text('Session checksum mismatch');expect(page.locator('#count')).to_have_text('3 editable notes')
            page.locator('#clear').click();expect(page.locator('#count')).to_have_text('0 editable notes')
            page.locator('#loadSession').set_input_files({'name':'idea.resonance','mimeType':'application/octet-stream','buffer':session_bytes});expect(page.locator('#status')).to_have_text('Full session loaded');expect(page.locator('#count')).to_have_text('3 editable notes')
            with page.expect_download() as d: page.locator('#sourceSave').click()
            assert pathlib.Path(d.value.path()).read_bytes()==recording
            page.locator('#undo').click();expect(page.locator('#count')).to_have_text('0 editable notes');page.locator('#redo').click();expect(page.locator('#count')).to_have_text('3 editable notes')
            print('PASS: full session, exact original bytes, corrupt file rejection and undo/redo')
            print('PASS: actual WAV import, worker transcription, original preservation')
            with page.expect_download() as d: page.locator('#save').click()
            project=json.loads(pathlib.Path(d.value.path()).read_bytes());assert [n['pitch'] for n in project['tracks'][0]['notes']]==[57,60,64]
            # Select a non-grid-aligned note through the canvas, edit it, and drag back to initial point.
            def point(n,delta=.06):
                page.locator('#roll').scroll_into_view_if_needed()
                return page.locator('canvas').evaluate('(c, n) => {const r=c.getBoundingClientRect(),s=document.querySelector("#roll");return {x:r.left+55+n.start*80-s.scrollLeft,y:r.top+(127-n.pitch)*22+11-s.scrollTop}}',{**n,'start':n['start']+delta})
            n=project['tracks'][0]['notes'][1];a=point(n);assert page.evaluate('(p) => document.elementFromPoint(p.x,p.y)?.tagName === \"CANVAS\"',a),a;page.mouse.click(a['x'],a['y']);expect(page.locator('#pitch')).to_have_value('60')
            page.mouse.move(a['x'],a['y']);page.mouse.down();page.mouse.move(a['x']+40,a['y']-44);page.mouse.move(a['x'],a['y']);page.mouse.up();expect(page.locator('#pitch')).to_have_value('60');assert abs(float(page.locator('#start').input_value())-n['start'])<1e-8
            # Direct resize from the right edge; default snap is 1/16 (quarter beat).
            edge=point(n,n['duration']-.04);assert page.evaluate('(p) => document.elementFromPoint(p.x,p.y)?.tagName === "CANVAS"',edge),edge
            page.mouse.move(edge['x'],edge['y']);page.mouse.down();page.mouse.move(edge['x']+20,edge['y']);page.mouse.up()
            assert math.isclose(float(page.locator('#duration').input_value()),n['duration']+.25,abs_tol=1e-8)
            page.locator('#undo').click();a=point(n);page.mouse.click(a['x'],a['y']);expect(page.locator('#pitch')).to_have_value('60')
            page.locator('#velocity').fill('52');page.locator('#apply').click();expect(page.locator('#velocity')).to_have_value('52')
            page.locator('#pitch').fill('62');page.locator('#apply').click();expect(page.locator('#pitch')).to_have_value('62')
            page.locator('#delete').click();expect(page.locator('#count')).to_have_text('2 editable notes');page.locator('#undo').click();expect(page.locator('#count')).to_have_text('3 editable notes')
            print('PASS: canvas selection, relative drag, edit, delete, undo')
            page.locator('#instrument').select_option('40');page.locator('#play').click();page.wait_for_timeout(200);page.locator('#stop').click()
            with page.expect_download() as d: page.locator('#export').click()
            midi=pathlib.Path(d.value.path()).read_bytes();assert midi[:4]==b'MThd' and bytes([0xc0,40]) in midi
            page.locator('#wav').click()
            expect(page.locator('#status')).to_have_text('WAV ready to save',timeout=30000)
            rendered=save_rendered()
            with wave.open(str(rendered.path()),'rb') as w:
                assert w.getframerate()==44100 and w.getnchannels()==2 and w.getnframes()>10000
                frames=w.readframes(w.getnframes());assert any(frames)
            print('PASS: preview playback, instrument selection, MIDI and rendered WAV exports')
            if os.environ.get('RESONANCE_SOUNDFONT'):
                page.locator('#soundEngine').select_option('sampled')
                page.locator('#instrument').select_option('42')
                page.locator('#play').click();expect(page.locator('#status')).to_have_text('Playing sampled instruments',timeout=30000)
                page.locator('#stop').click();expect(page.locator('#status')).to_have_text('Playback stopped')
                page.locator('#wav').click()
                expect(page.locator('#status')).to_have_text('WAV ready to save',timeout=30000)
                rendered=save_rendered()
                with wave.open(str(rendered.path()),'rb') as w:
                    assert w.getframerate()==44100 and w.getnchannels()==2 and w.getsampwidth()==2
                    frames=w.readframes(w.getnframes());assert any(frames)
                expect(page.locator('#status')).to_have_text('WAV ready to save')
                page.locator('#soundEngine').select_option('basic');page.locator('#instrument').select_option('40')
                print('PASS: real sampled cello preview, stop, stereo WAV and basic mode restoration')

            page.locator('#bpm').fill('140');page.locator('#bpm').press('Tab');page.locator('#load').set_input_files({'name':'project.json','mimeType':'application/json','buffer':json.dumps(project).encode()});expect(page.locator('#status')).to_have_text('Project loaded');expect(page.locator('#bpm')).to_have_value('120');page.locator('#undo').click();expect(page.locator('#bpm')).to_have_value('140');expect(page.locator('#instrument')).to_have_value('40')
            page.locator('#load').set_input_files({'name':'bad.json','mimeType':'application/json','buffer':b'{"version":1,"bpm":120,"instrument":0,"notes":[null]}'});expect(page.locator('#status')).to_have_text('Invalid project');expect(page.locator('#count')).to_have_text('3 editable notes')
            print('PASS: project restoration, undo metadata, invalid input rejection')
            # Legacy projects migrate into the multi-track schema.
            legacy={'version':1,'bpm':120,'instrument':0,'notes':project['tracks'][0]['notes']}
            page.locator('#load').set_input_files({'name':'legacy.json','mimeType':'application/json','buffer':json.dumps(legacy).encode()})
            expect(page.locator('#status')).to_have_text('Project loaded');expect(page.locator('#trackCount')).to_have_text('1 / 8 tracks')
            def save_project():
                with page.expect_download() as d: page.locator('#save').click()
                return json.loads(pathlib.Path(d.value.path()).read_bytes())
            page.locator('#up').click();assert [n['pitch'] for n in save_project()['tracks'][0]['notes']]==[69,72,76]
            page.locator('#undo').click();assert save_project()['tracks'][0]['notes']==legacy['notes']
            page.locator('#harmony').click();expect(page.locator('#trackCount')).to_have_text('2 / 8 tracks');expect(page.locator('#instrument')).to_have_value('40')
            harmony_project=save_project();assert harmony_project['tracks'][0]['notes']==legacy['notes'] and len(harmony_project['tracks'][1]['notes'])==3
            page.locator('#track').select_option('0');page.locator('#bass').click();expect(page.locator('#trackCount')).to_have_text('3 / 8 tracks');expect(page.locator('#instrument')).to_have_value('33')
            combined=save_project();assert combined['tracks'][0]['notes']==legacy['notes'] and combined['tracks'][1]['notes']==harmony_project['tracks'][1]['notes']
            with page.expect_download() as d: page.locator('#export').click()
            midi=pathlib.Path(d.value.path()).read_bytes();assert midi[8:12]==bytes([0,1,0,4]) and bytes([0xc0,0]) in midi and bytes([0xc1,40]) in midi and bytes([0xc2,33]) in midi
            page.locator('#wav').click()
            expect(page.locator('#status')).to_have_text('WAV ready to save',timeout=30000)
            rendered=save_rendered()
            mixed=pathlib.Path(rendered.path()).read_bytes()
            assert mixed[:4]==b'RIFF' and len(mixed)>10000
            page.locator('#mute').check();with_mute=save_project();assert with_mute['tracks'][2]['muted']
            page.locator('#wav').click()
            expect(page.locator('#status')).to_have_text('WAV ready to save',timeout=30000)
            rendered=save_rendered()
            assert pathlib.Path(rendered.path()).read_bytes()!=mixed
            with page.expect_download() as d: page.locator('#export').click()
            assert pathlib.Path(d.value.path()).read_bytes()[11]==3
            page.locator('#removeTrack').click();expect(page.locator('#trackCount')).to_have_text('2 / 8 tracks');page.locator('#undo').click();expect(page.locator('#trackCount')).to_have_text('3 / 8 tracks');expect(page.locator('#mute')).to_be_checked()
            page.locator('#load').set_input_files({'name':'arrangement.json','mimeType':'application/json','buffer':json.dumps(combined).encode()});expect(page.locator('#status')).to_have_text('Project loaded');assert save_project()==combined
            page.locator('#track').select_option('0');page.locator('#duplicate').click();expect(page.locator('#trackCount')).to_have_text('4 / 8 tracks');page.locator('#down').click();assert save_project()['tracks'][0]['notes']==legacy['notes']
            page.locator('#addTrack').click();expect(page.locator('#count')).to_have_text('0 editable notes');expect(page.locator('#play')).to_be_enabled()
            page.locator('#trackName').fill('Lead idea');page.locator('#trackName').press('Tab');assert save_project()['tracks'][-1]['name']=='Lead idea'
            # Mixer settings, track overview and undo/redo must round-trip without changing notes.
            page.locator('#timeline .timeline-lane').nth(0).click();expect(page.locator('#track')).to_have_value('0')
            page.locator('#volume').fill('50');page.locator('#volume').dispatch_event('change');expect(page.locator('#volumeValue')).to_have_text('50%')
            page.locator('#pan').fill('-100');page.locator('#pan').dispatch_event('change');expect(page.locator('#panValue')).to_have_text('L 100')
            page.locator('#solo').check();mix_project=save_project();assert mix_project['tracks'][0]['volume']==.5 and mix_project['tracks'][0]['pan']==-1 and mix_project['tracks'][0]['solo']
            with page.expect_download() as d: page.locator('#export').click()
            midi=pathlib.Path(d.value.path()).read_bytes();assert midi[11]==2 and bytes([0xb0,7,50]) in midi and bytes([0xb0,10,0]) in midi
            page.locator('#wav').click()
            expect(page.locator('#status')).to_have_text('WAV ready to save',timeout=30000)
            rendered=save_rendered()
            with wave.open(str(rendered.path()),'rb') as w:
                raw=w.readframes(w.getnframes());assert w.getnchannels()==2
            samples=struct.unpack('<'+'h'*(len(raw)//2),raw);left=sum(x*x for x in samples[::2]);right=sum(x*x for x in samples[1::2]);assert left>0 and left>right*5,(left,right)
            # Save link is persistent; the same rendered bytes can be downloaded again.
            solo_bytes=pathlib.Path(rendered.path()).read_bytes()
            again=save_rendered()
            assert pathlib.Path(again.path()).read_bytes()==solo_bytes
            # Stem isolation is explicit, and WAV-only processing leaves the project intact.
            page.locator('#normalize').check();page.locator('#fade').select_option('0.02');page.locator('#lowCut').check();page.locator('.exportEffects summary').click();page.locator('#eqLow').fill('6');page.locator('#eqHigh').fill('-3');page.locator('#compression').select_option('4');page.locator('#delayMix').fill('15');page.locator('#reverbMix').fill('20')
            page.locator('#stem').click();expect(page.locator('#status')).to_have_text('WAV ready to save',timeout=30000)
            stem=save_rendered()
            assert stem.suggested_filename=='resonance-track.wav'
            with wave.open(str(stem.path()),'rb') as w: raw=w.readframes(w.getnframes());assert w.getnchannels()==2
            assert raw[:4]==b'\0'*4 and raw[-4:]==b'\0'*4 and any(raw)
            assert save_project()==mix_project
            page.locator('#resetEffects').click();expect(page.locator('#compression')).to_have_value('1');page.locator('.exportEffects summary').click()
            print('PASS: explicit WAV save/retry, isolated track, mastering, project preservation')
            page.locator('#undo').click();expect(page.locator('#solo')).not_to_be_checked();page.locator('#redo').click();expect(page.locator('#solo')).to_be_checked();assert save_project()==mix_project
            page.locator('#shiftRight').click();after=save_project();assert after['tracks'][0]['notes'][0]['start']==mix_project['tracks'][0]['notes'][0]['start']+4
            page.locator('#shiftLeft').click();returned=save_project();assert all(math.isclose(a['start'],b['start'],abs_tol=1e-9) and a['pitch']==b['pitch'] and a['duration']==b['duration'] for a,b in zip(returned['tracks'][0]['notes'],mix_project['tracks'][0]['notes']))
            page.locator('#undo').click();page.locator('#redo').click();assert save_project()==returned
            page.locator('#load').set_input_files({'name':'legacy.json','mimeType':'application/json','buffer':json.dumps(legacy).encode()});expect(page.locator('#status')).to_have_text('Project loaded')
            page.locator('#chords').click();expect(page.locator('#trackCount')).to_have_text('2 / 8 tracks');assert len(save_project()['tracks'][1]['notes'])==3
            page.locator('#timeline .timeline-lane').nth(0).click();page.locator('#variation').click();expect(page.locator('#trackCount')).to_have_text('3 / 8 tracks');v=save_project();assert v['tracks'][0]['notes']==legacy['notes'] and v['tracks'][2]['notes']!=legacy['notes']
            print('PASS: arrangement overview, mixer pan/volume/solo, stereo PCM, MIDI controllers, shift, redo, chords and variations')
            page.locator('#load').set_input_files({'name':'legacy.json','mimeType':'application/json','buffer':json.dumps(legacy).encode()});expect(page.locator('#status')).to_have_text('Project loaded')
            page.locator('#root').select_option('1');page.locator('#scaleFix').click();assert [n['pitch'] for n in save_project()['tracks'][0]['notes']]==[56,60,63]
            page.locator('#undo').click();assert save_project()['tracks'][0]['notes']==legacy['notes'];page.locator('#mute').check();expect(page.locator('#play')).to_be_disabled();expect(page.locator('#wav')).to_be_disabled();page.locator('#undo').click();expect(page.locator('#play')).to_be_enabled()
            print('PASS: legacy migration, transpose undo, harmony and bass tracks, multitrack MIDI, mute, removal undo, save/reopen, duplicate isolation')

            # Editable percussion, Standard MIDI roundtrip, invalid import is atomic.
            page.locator('#drumStyle').select_option('house');page.locator('#addDrums').click();expect(page.locator('#trackCount')).to_have_text('2 / 8 tracks');expect(page.locator('#kitStatus')).to_be_visible();expect(page.locator('#instrument')).to_be_disabled();expect(page.locator('#record')).to_be_disabled();expect(page.locator('#addDrums')).to_be_disabled()
            percussion=save_project();assert percussion['tracks'][1]['percussion'] and len(percussion['tracks'][1]['notes'])>=12
            with page.expect_download() as d: page.locator('#export').click()
            midi=pathlib.Path(d.value.path()).read_bytes();assert bytes([0x99,36]) in midi and bytes([0x99,38]) in midi
            page.locator('#wav').click()
            expect(page.locator('#status')).to_have_text('WAV ready to save',timeout=30000)
            rendered=save_rendered()
            with wave.open(str(rendered.path()),'rb') as w: assert w.getnchannels()==2 and any(w.readframes(w.getnframes()))
            if os.environ.get('RESONANCE_SOUNDFONT'):
                page.locator('#soundEngine').select_option('sampled')
                page.locator('#wav').click()
                expect(page.locator('#status')).to_have_text('WAV ready to save',timeout=30000)
                rendered=save_rendered()
                with wave.open(str(rendered.path()),'rb') as w: assert w.getnchannels()==2 and any(w.readframes(w.getnframes()))
                page.locator('#soundEngine').select_option('basic')
            page.locator('#loadMidi').set_input_files({'name':'export.mid','mimeType':'audio/midi','buffer':midi});expect(page.locator('#status')).to_contain_text('MIDI imported.');imported=save_project();assert len(imported['tracks'])==2 and imported['tracks'][1]['percussion']
            for a,b in zip(percussion['tracks'],imported['tracks']):
                assert a['instrument']==b['instrument'] and len(a['notes'])==len(b['notes'])
                for n,m in zip(sorted(a['notes'],key=lambda n:(n['start'],n['pitch'])),b['notes']): assert n['pitch']==m['pitch'] and abs(n['start']-m['start'])<=1/480 and abs(n['duration']-m['duration'])<=1/480 and abs(n['velocity']-m['velocity'])<=1/127
            page.locator('#loadMidi').set_input_files({'name':'invalid.mid','mimeType':'audio/midi','buffer':b'invalid'});expect(page.locator('#status')).to_have_text('Invalid MIDI file size');assert save_project()==imported
            page.locator('#load').set_input_files({'name':'legacy.json','mimeType':'application/json','buffer':json.dumps(legacy).encode()});expect(page.locator('#status')).to_have_text('Project loaded')
            print('PASS: editable drum kit, MIDI channel 10, WAV output, roundtrip and invalid input rejection')
            page.locator('#upload').set_input_files({'name':'silent.wav','mimeType':'audio/wav','buffer':audio([0])});expect(page.locator('#status')).to_contain_text('No clear pitches detected');expect(page.locator('#count')).to_have_text('3 editable notes')
            page.locator('#record').click();expect(page.locator('#record')).to_have_text('Stop recording');page.wait_for_timeout(700);page.locator('#record').click();expect(page.locator('#record')).to_have_text('Record microphone');expect(page.locator('#record')).to_be_enabled(timeout=15000)
            print('PASS: silent recording handling and simulated microphone lifecycle')
            if os.environ.get('RESONANCE_ML_PYTHON'):
                page.locator('#transcriptionEngine').select_option('neural')
                page.locator('#upload').set_input_files({'name':'neural.wav','mimeType':'audio/wav','buffer':audio([261.626,329.628],.8,.4)})
                expect(page.locator('#status')).to_contain_text('Review pitch and timing',timeout=150000)
                neural=save_project()['tracks'][0]['notes']
                assert {60,64}.issubset({n['pitch'] for n in neural}),neural
                expect(page.locator('#neuralOptions')).to_be_visible()
                page.locator('#neuralMin').fill('60');page.locator('#neuralMax').fill('60')
                page.locator('#retryTranscription').click();expect(page.locator('#status')).to_contain_text('Review pitch and timing',timeout=150000)
                tuned=save_project()['tracks'][0]['notes'];assert tuned and all(n['pitch']==60 for n in tuned),tuned
                page.locator('#undo').click();assert save_project()['tracks'][0]['notes']==neural
                page.locator('#neuralMin').fill('0');page.locator('#neuralMax').fill('127')
                print('PASS: actual neural upload, range-restricted retry and undo')
            if ace:
                expect(page.locator('#generationStatus')).to_contain_text('Local ACE-Step configured')
                before=save_project();page.locator('#generationPrompt').fill('Protocol fixture');page.locator('#generateSong').click();expect(page.locator('#generationStatus')).to_contain_text('Generation submitted');expect(page.locator('#generateSong')).to_be_disabled()
                page.locator('#checkSong').click();expect(page.locator('#generationStatus')).to_contain_text('Generated audio ready');expect(page.locator('#generatedAudio')).to_be_visible()
                with page.expect_download() as generated: page.locator('#generatedDownload').click()
                assert pathlib.Path(generated.value.path()).read_bytes()==fixture
                assert save_project()==before
                # Source-conditioned calls exercise the real multipart protocol but return a synthetic fixture.
                page.locator('#generationTask').select_option('cover');page.locator('#generationSource').select_option('file')
                page.locator('#generationFile').set_input_files({'name':'source.wav','mimeType':'audio/wav','buffer':audio([261.626,329.628,391.995,523.251],3,0)})
                page.locator('#generationSeed').fill('42');page.locator('#generateSong').click();expect(page.locator('#generationStatus')).to_contain_text('Generation submitted',timeout=45000)
                page.locator('#checkSong').click();expect(page.locator('#generationStatus')).to_contain_text('Generated audio ready');assert save_project()==before
                page.locator('#generationTask').select_option('repaint');page.locator('#generationStart').fill('2');page.locator('#generationEnd').fill('4')
                page.locator('#generateSong').click();expect(page.locator('#generationStatus')).to_contain_text('Generation submitted',timeout=45000)
                page.locator('#checkSong').click();expect(page.locator('#generationStatus')).to_contain_text('Generated audio ready');assert save_project()==before
                # Render a bounded source edit and send that snapshot through the cover adapter.
                page.locator('#transcriptionEngine').select_option('fast');page.locator('#upload').set_input_files({'name':'source.wav','mimeType':'audio/wav','buffer':audio([261.626,329.628,391.995,523.251],3,0)})
                expect(page.locator('#status')).to_contain_text('Review pitch and timing',timeout=30000);source_project=save_project()
                page.locator('.sourceEditor summary').click();page.locator('#sourceInspect').click();expect(page.locator('#sourceWave')).to_be_visible(timeout=15000)
                page.locator('#clipStart').fill('1');page.locator('#clipEnd').fill('11');page.locator('#clipRender').click();expect(page.locator('#sourceEditStatus')).to_contain_text('Edited copy ready (10.000 s)',timeout=30000)
                page.locator('.sourceEditor summary').click();page.locator('#generationTask').select_option('cover');page.locator('#generationSource').select_option('edited')
                page.locator('#generateSong').click();expect(page.locator('#generationStatus')).to_contain_text('Generation submitted',timeout=45000)
                page.locator('#checkSong').click();expect(page.locator('#generationStatus')).to_contain_text('Generated audio ready');assert save_project()==source_project
                print('PASS: source-conditioned cover and repaint HTTP fixtures, including edited source snapshot; project unchanged')
                page.reload();expect(page.locator('#generationStatus')).to_contain_text('A generated result is available');page.locator('#checkSong').click();expect(page.locator('#generationStatus')).to_contain_text('Generated audio ready')
                print('PASS: mocked local generation workflow, byte-exact result and reload recovery')
            else:
                expect(page.locator('#generationStatus')).to_contain_text('Local ACE-Step unavailable');expect(page.locator('#generateSong')).to_be_disabled()
            expect(page.locator('#separationStatus')).to_contain_text('Local Demucs unavailable' if not os.environ.get('RESONANCE_DEMUCS_PYTHON') else 'Local separation ready',timeout=150000)
            assert not errors,errors
            print('PASS: no uncaught page errors')
            browser.close()
    finally:
        server.terminate();server.wait(timeout=5)
        if ace: ace.shutdown();ace.server_close()
if __name__=='__main__': run()
