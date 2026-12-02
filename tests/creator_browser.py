"""Simple creator browser smoke: explicit protocol fixture, NOT AI inference."""
import io, json, os, pathlib, subprocess, threading, time, urllib.request, wave
from email.parser import BytesParser
from email.policy import default as email_policy
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright, expect
from browser import audio
ROOT=pathlib.Path(__file__).resolve().parent.parent
PORT=18768
PROMPT='Nostalgic solo acoustic piano with a gentle, expressive performance'
REFERENCE=audio([220,261.626,329.628],.6,.1)
OUTPUT=audio([329.628,392,523.251],.8,.1)

def run():
    state={'submissions':0,'polls':0,'fail':False,'errors':[]}
    class Fixture(BaseHTTPRequestHandler):
        def log_message(self,*args): pass
        def reply(self,data,kind='application/json'):
            self.send_response(200);self.send_header('Content-Type',kind);self.send_header('Content-Length',str(len(data)));self.end_headers();self.wfile.write(data)
        def wrapped(self,data): self.reply(json.dumps({'code':200,'error':None,'data':data}).encode())
        def do_GET(self):
            if self.path=='/v1/models': return self.wrapped({'default_model':'acestep-v15-turbo','models':[{'name':'acestep-v15-turbo','is_default':True}]})
            if self.path=='/v1/audio?path=creator.wav': return self.reply(OUTPUT,'audio/wav')
            self.send_error(404)
        def do_POST(self):
            raw=self.rfile.read(int(self.headers['Content-Length']))
            try:
                if self.path=='/release_task':
                    state['submissions']+=1;state['polls']=0
                    if self.headers['Content-Type'].startswith('multipart/form-data'):
                        message=BytesParser(policy=email_policy).parsebytes(('Content-Type: '+self.headers['Content-Type']+'\r\nMIME-Version: 1.0\r\n\r\n').encode()+raw)
                        payload={}
                        for part in message.iter_parts():
                            key=part.get_param('name',header='content-disposition')
                            if key=='src_audio':
                                with wave.open(io.BytesIO(part.get_payload(decode=True)),'rb') as w:
                                    assert w.getnchannels()==2 and w.getframerate()==44100 and 1<=w.getnframes()/44100<=30
                                payload[key]=True
                            else: payload[key]=part.get_payload(decode=True).decode()
                        assert payload['task_type']=='cover' and payload['audio_cover_strength']=='0.5' and payload['src_audio']
                    else:
                        payload=json.loads(raw);assert payload['task_type']=='text2music'
                    assert payload['prompt']==PROMPT and payload['lyrics']=='[Instrumental]' and 'bpm' not in payload and 'key_scale' not in payload
                    return self.wrapped({'task_id':'creator-'+str(state['submissions'])})
                if self.path=='/query_result':
                    state['polls']+=1;key=json.loads(raw)['task_id_list'][0];assert key=='creator-'+str(state['submissions'])
                    return self.wrapped([{'task_id':key,'status':2 if state['fail'] else 0 if state['polls']==1 else 1,'result':json.dumps([{'file':'/v1/audio?path=creator.wav'}])}])
                self.send_error(404)
            except Exception as e:
                state['errors'].append(repr(e));self.send_error(500)
    fixture=ThreadingHTTPServer(('127.0.0.1',0),Fixture);threading.Thread(target=fixture.serve_forever,daemon=True).start()
    env={**os.environ,'PORT':str(PORT),'HOST':'127.0.0.1','RESONANCE_ACE_URL':'http://127.0.0.1:'+str(fixture.server_address[1]),'RESONANCE_ACE_TOKEN':''}
    server=subprocess.Popen(['node','server.mjs'],cwd=ROOT,env=env)
    try:
        url=f'http://127.0.0.1:{PORT}/'
        for _ in range(60):
            try: urllib.request.urlopen(url,timeout=1).close();break
            except OSError: time.sleep(.1)
        else: raise RuntimeError('studio startup failed')
        with sync_playwright() as p:
            name=os.environ.get('RESONANCE_BROWSER','chromium');options={'executable_path':os.environ['CHROMIUM_PATH']} if name=='chromium' and os.environ.get('CHROMIUM_PATH') else {};browser=getattr(p,name).launch(**options)
            page=browser.new_page(accept_downloads=True,viewport={'width':1280,'height':850});errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
            page.goto(url);expect(page.locator('#engineBadge')).to_have_text('Local model connected');expect(page.locator('#createMusic')).to_be_disabled();expect(page.locator('#roll')).to_have_count(0)
            page.locator('#createPrompt').fill(PROMPT);page.locator('#referenceFile').set_input_files({'name':'my-reference.wav','mimeType':'audio/wav','buffer':REFERENCE});expect(page.locator('#referenceStatus')).to_contain_text('creative reference',timeout=15000);expect(page.locator('#referencePlayer')).to_be_visible();expect(page.locator('#createMusic')).to_be_enabled()
            page.locator('#createMusic').click();expect(page.locator('#resultPanel')).to_be_visible(timeout=30000);expect(page.locator('#resultName')).to_have_text(PROMPT);expect(page.locator('#referencePlayer')).to_be_visible();assert state['submissions']==1 and state['polls']>=2
            result=page.locator('#downloadMusic').evaluate('async a => Array.from(new Uint8Array(await (await fetch(a.href)).arrayBuffer()))');assert bytes(result)==OUTPUT and bytes(result)!=REFERENCE
            with page.expect_download(timeout=30000) as d: page.locator('#downloadMusic').click()
            assert pathlib.Path(d.value.path()).read_bytes()==OUTPUT
            old_href=page.locator('#downloadMusic').get_attribute('href');state['fail']=True;page.locator('#createMusic').click();expect(page.locator('#createError')).to_contain_text('previous audio is kept',timeout=30000);assert page.locator('#downloadMusic').get_attribute('href')==old_href
            state['fail']=False;page.locator('#removeReference').click();expect(page.locator('#referencePlayer')).to_be_hidden();page.locator('#createMusic').click();expect(page.locator('#resultPanel')).to_be_visible();expect(page.locator('#createMusic')).to_be_enabled(timeout=30000);assert state['submissions']==3
            page.reload();expect(page.locator('#resultPanel')).to_be_visible(timeout=30000);assert state['submissions']==3
            page.get_by_role('link',name='Advanced editor').click();expect(page.locator('#roll')).to_be_visible();page.get_by_role('link',name='Back to Create').click();expect(page.locator('#createPrompt')).to_be_visible()
            assert not errors,errors;assert not state['errors'],state['errors'];browser.close()
        print('PASS: simple creator reference import, automatic polling, download, failed-result recovery, text-only creation, navigation (protocol fixture only)')
    finally:
        server.terminate();server.wait(timeout=10);fixture.shutdown();fixture.server_close()
if __name__=='__main__':run()
