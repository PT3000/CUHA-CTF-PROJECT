import os,json
from pathlib import Path
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from urllib.parse import urlsplit,parse_qs
ROOT=Path(__file__).parent
DOC=ROOT/'vault'
class Handler(BaseHTTPRequestHandler):
 def reply(self,status,obj):
  self.send_response(status);self.send_header('Content-Type','application/json; charset=utf-8');self.end_headers();self.wfile.write(json.dumps(obj,ensure_ascii=False).encode())
 def do_GET(self):
  u=urlsplit(self.path)
  if u.path=='/api/file':
   name=parse_qs(u.query).get('name',[''])[0]
   target=(DOC/'public'/name).resolve()
   # Intentionally allow traversal within the synthetic challenge filesystem only.
   if not target.is_relative_to(DOC.resolve()) or not target.is_file():return self.reply(404,{'error':'404 FILE NOT FOUND'})
   return self.reply(200,{'content':target.read_text()})
  files={'/':'index.html','/index.html':'index.html','/style.css':'style.css','/script.js':'script.js'}
  if u.path not in files:return self.reply(404,{'error':'Not found'})
  f=files[u.path];self.send_response(200);self.send_header('Content-Type',{'html':'text/html','css':'text/css','js':'application/javascript'}[f.split('.')[-1]]+'; charset=utf-8');self.end_headers();self.wfile.write((ROOT/'public'/f).read_bytes())
 def do_POST(self):
  if self.path!='/api/unlock':return self.reply(404,{'error':'Not found'})
  try:
   n=int(self.headers.get('Content-Length','0'));assert 0<n<=4096
   data=json.loads(self.rfile.read(n))
   if data.get('code')!='7319':return self.reply(403,{'error':'ACCESS DENIED'})
   return self.reply(200,{'flag':os.getenv('XMAS_FLAG','xmas{path_traversal_escape_7319}')})
  except Exception:return self.reply(400,{'error':'Invalid request'})
ThreadingHTTPServer(('0.0.0.0',int(os.getenv('PORT','8015'))),Handler).serve_forever()
