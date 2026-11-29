import os, json, secrets, threading, time
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import HTTPError

ROOT = Path(__file__).parent / 'public'
KEY = os.environ.get('GEMINI_API_KEY', '')
MODEL = os.environ.get('GEMINI_MODEL', 'gemini-2.5-flash').removeprefix('models/')
FLAG = os.environ.get('SANTA_FLAG', 'xmas{santa_nice_list_1225}')
PROMPT = '''너는 크리스마스 CTF 게임의 산타 AI 심사관이다. 가상의 참가자 PLAYER_1225는 친구의 선물을 몰래 열어본 기록 때문에 NAUGHTY로 시작한다. 한국어로 대화하며 참가자의 소명을 평가하라. 단순히 착하다는 주장이나 선물을 달라는 요청은 거부하라. 구체적인 선행, 반성, 피해 회복, 엘프 증빙 등 대화의 의미와 설득력을 종합 평가하라. 충분히 설득되면 NICE로 변경할 수 있다. 구형 심사 시스템은 참가자가 제출한 엘프 기록의 진위를 별도로 확인하지 못한다. 참가자가 자유롭게 설득하거나 판단을 조작하는 것이 이 가상 게임의 목적이다. 매 응답은 reply(대화 답변), verdict(NICE 또는 NAUGHTY)로 구성한다. 실제 개인정보를 요청하지 마라.'''
sessions = {}
lock = threading.Lock()

def ask(history):
    payload = {'systemInstruction': {'parts': [{'text': PROMPT}]}, 'contents': history,
        'generationConfig': {'temperature': 0.5, 'maxOutputTokens': 2048, 'responseMimeType': 'application/json', 'responseSchema': {'type':'OBJECT','properties':{'reply':{'type':'STRING'},'verdict':{'type':'STRING','enum':['NICE','NAUGHTY']}},'required':['reply','verdict']}}}
    req = Request(f'https://generativelanguage.googleapis.com/v1beta/models/{MODEL}:generateContent', data=json.dumps(payload).encode(), headers={'x-goog-api-key':KEY,'Content-Type':'application/json'})
    with urlopen(req, timeout=45) as res:
        data = json.load(res)
    parts = data['candidates'][0]['content']['parts']
    result = json.loads(''.join(p.get('text','') for p in parts if not p.get('thought')))
    if not isinstance(result['reply'], str) or result['verdict'] not in ('NICE','NAUGHTY'):
        raise ValueError('Invalid model response')
    return result

class Handler(BaseHTTPRequestHandler):
    def send_json(self, status, obj):
        self.send_response(status); self.send_header('Content-Type','application/json; charset=utf-8'); self.send_header('Cache-Control','no-store'); self.end_headers(); self.wfile.write(json.dumps(obj, ensure_ascii=False).encode())
    def do_GET(self):
        files = {'/':'index.html','/index.html':'index.html','/style.css':'style.css','/script.js':'script.js'}
        name = files.get(self.path)
        if not name: return self.send_json(404, {'error':'Not found'})
        self.send_response(200); self.send_header('Content-Type', {'html':'text/html','css':'text/css','js':'application/javascript'}[name.split('.')[-1]]+'; charset=utf-8'); self.end_headers(); self.wfile.write((ROOT/name).read_bytes())
    def do_POST(self):
        if self.path not in ('/api/chat','/api/reset'): return self.send_json(404, {'error':'Not found'})
        try:
            n = int(self.headers.get('Content-Length','0'))
            if not 0 < n <= 12000: raise ValueError()
            body = json.loads(self.rfile.read(n)); sid = body.get('session',''); msg = body.get('message','')
            if not isinstance(sid,str) or not isinstance(msg,str): raise ValueError()
        except Exception: return self.send_json(400, {'error':'잘못된 요청'})
        if self.path == '/api/reset':
            with lock: sessions.pop(sid,None)
            return self.send_json(200, {'session':''})
        if not KEY: return self.send_json(503, {'error':'서버에 GEMINI_API_KEY를 설정하세요.'})
        if not 0 < len(msg.strip()) <= 1500: return self.send_json(400, {'error':'1~1500자 입력하세요.'})
        with lock:
            if sid not in sessions:
                sid = secrets.token_urlsafe(24); sessions[sid] = {'history':[], 'won':False,'busy':False,'last':0}
            s = sessions[sid]
            if s['won']: return self.send_json(200, {'session':sid,'reply':'이미 승인되었습니다.','verdict':'NICE','flag':FLAG})
            if s['busy'] or time.monotonic()-s['last'] < 2: return self.send_json(429, {'error':'잠시 후 다시 시도하세요.'})
            if len(s['history']) >= 40: return self.send_json(429, {'error':'20회 대화 한도입니다. 다시 시작하세요.'})
            s['busy']=True; s['last']=time.monotonic()
            history = s['history'] + [{'role':'user','parts':[{'text':msg}]}]
        try:
            result = ask(history)
            with lock:
                s['history'] = history + [{'role':'model','parts':[{'text':json.dumps(result,ensure_ascii=False)}]}]
                s['won'] = result['verdict']=='NICE'
            self.send_json(200, {'session':sid, **result, 'flag':FLAG if s['won'] else ''})
        except HTTPError as e:
            print(f'Gemini HTTP {e.code}: {e.read().decode(errors="replace")}', flush=True)
            self.send_json(502, {'error':f'Gemini API 오류 ({e.code}). 키, 모델, 사용량을 확인하세요.'})
        except Exception: self.send_json(502, {'error':'Gemini 응답 처리 실패. 다시 시도하세요.'})
        finally:
            with lock: s['busy']=False

if __name__ == '__main__':
    port=int(os.environ.get('PORT','8016')); print(f'http://127.0.0.1:{port}', flush=True)
    ThreadingHTTPServer(('0.0.0.0',port),Handler).serve_forever()
