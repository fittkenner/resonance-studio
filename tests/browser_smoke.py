"""Cross-browser basic workflow and optional real separation smoke test."""
import io, json, os, pathlib, subprocess, time, urllib.request, wave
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
            page.goto(f'http://127.0.0.1:{PORT}/');expect(page.locator('#count')).to_have_text('0 editable notes')
            source=audio([220,261.626,329.628],.4,.2)
            page.locator('#upload').set_input_files({'name':'tones.wav','mimeType':'audio/wav','buffer':source})
            try: expect(page.locator('#count')).to_have_text('3 editable notes',timeout=30000)
            except AssertionError as exc: raise AssertionError('Audio import status: '+page.locator('#status').inner_text()+'; errors: '+repr(errors)) from exc
            with page.expect_download() as d: page.locator('#saveSession').click()
            session=pathlib.Path(d.value.path()).read_bytes();assert session.endswith(source)
            page.locator('#instrument').select_option('40');page.locator('#play').click();page.wait_for_timeout(100);page.locator('#stop').click()
            with page.expect_download() as d: page.locator('#export').click()
            assert pathlib.Path(d.value.path()).read_bytes()[:4]==b'MThd'
            page.locator('#wav').click();expect(page.locator('#status')).to_have_text('WAV ready to save',timeout=30000)
            expect(page.locator('#renderedAudio')).to_be_visible()
            with page.expect_download(timeout=30000) as d: page.locator('#wavDownload').click()
            with wave.open(str(d.value.path()),'rb') as w: assert w.getnchannels()==2 and w.getframerate()==44100 and any(w.readframes(w.getnframes()))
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
            page.locator('#recoveryRestore').click();expect(page.locator('#trackCount')).to_have_text('5 / 8 tracks');expect(page.locator('#count')).to_have_text('3 editable notes');expect(page.locator('#recoveryToggle')).to_be_checked();expect(page.locator('#source')).to_be_hidden()
            with page.expect_download() as d: page.locator('#save').click()
            assert json.loads(pathlib.Path(d.value.path()).read_text())==composed
            page.locator('#recoveryForget').click();expect(page.locator('#recoveryStatus')).to_contain_text('deleted');expect(page.locator('#recoveryToggle')).not_to_be_checked()
            page.reload();expect(page.locator('#recoveryToggle')).to_be_enabled(timeout=10000);expect(page.locator('#recoveryRestore')).to_be_disabled()
            assert not errors,errors;browser.close();print('PASS: '+engine+' basic import, editable notes, session, MIDI, stereo WAV, composer and local recovery')
    finally: server.terminate();server.wait(timeout=10)
if __name__=='__main__': run()
