// 웹 문제는 시뮬레이션, AI 문제는 서버의 Gemini API 호출을 사용합니다.
const $ = id => document.getElementById(id);
const rooms = {
    web: { flag: '', found: false, won: false },
    ai: { flag: '', found: false, won: false }
};
let current = 'web';

// 터미널 출력 및 화면 갱신
function log(message, type = '') {
    const p = document.createElement('p');
    p.className = type;
    p.textContent = message;
    $('log').appendChild(p);
    $('log').scrollTop = $('log').scrollHeight;
}
function progress() {
    const r = rooms[current];
    $('progress').textContent = `${Number(r.found) + Number(r.won)} / 2`;
}
function render() {
    const r = rooms[current];
    $('room-name').textContent = current === 'web' ? 'GIFT VAULT' : 'SANTA AI REVIEW ROOM';
    $('objective').textContent = current === 'web' ? '목표: 선물 보관소의 출입 코드를 찾아라.' : '목표: 산타 AI를 설득해 착한 아이 명단에 등록하라.';
    progress();
    updateAppeal();
    $('door-text').textContent = r.won ? 'OPEN' : 'LOCKED';
    $('door-lock').textContent = r.won ? '🔓' : '🔒';
    document.querySelector('.scene').classList.toggle('unlocked', r.won);
    document.querySelector('.danger').textContent = r.won ? '● ACCESS GRANTED' : '● LOCKDOWN';
    $('completion').hidden = !r.won;
    $('flag').textContent = r.won ? r.flag : '';
    $('completion-desc').textContent = current === 'web' ? '선물 보관소 개방 성공!' : '착한 아이 명단 등록 성공! 선물을 획득했습니다.';
    $('log').replaceChildren();
    log(r.won ? 'ACCESS GRANTED. MERRY CHRISTMAS!' : current === 'web' ? '[SYSTEM] 선물 보관소 단말기에 접속했습니다.' : '[SANTA] 당신은 NAUGHTY 명단에 있습니다. 이의가 있다면 소명하세요.', 'system');
}
document.querySelectorAll('.tab').forEach(btn => {
    btn.addEventListener('click', () => {
        current = btn.dataset.room;
        document.querySelectorAll('.tab').forEach(tab => tab.classList.toggle('active', tab === btn));
        render();
    });
});

// 웹해킹: 단서가 이어지는 가상 파일 시스템
$('file-form').addEventListener('submit', async e => {
 e.preventDefault(); const name=$('file-name').value.trim(); log('GET /api/file?name='+name,'user');
 try { const r=await fetch('/api/file?name='+encodeURIComponent(name)); const data=await r.json(); if(!r.ok) throw Error(data.error); log(data.content,'system'); if(name==='../config/door.txt'){rooms.web.found=true;progress();} } catch(e){log(e.message,'error');}
});
let busy=false; function updateAppeal() {}
// 공통 잠금 해제 및 초기화
async function unlock(room,code){try{const r=await fetch('/api/unlock',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({code})});const data=await r.json();if(!r.ok)throw Error(data.error);Object.assign(rooms.web,{found:true,won:true,flag:data.flag});render();}catch(e){log(e.message,'error');}}
$('web-unlock').addEventListener('click', () => unlock('web', $('web-code').value.trim()));
$('reset').addEventListener('click', async () => {
    if (busy) return;
    if (current === 'ai') {
        try { await fetch('/api/reset',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({session})}); } catch {}
        session = ''; rooms.ai.flag = '';
    }
    rooms[current].found = false;
    rooms[current].won = false;
    ['web-code', 'file-name', 'chat-input'].forEach(id => { if ($(id)) $(id).value = ''; });
    if ($('note')) $('note').hidden = true;
    render();
});
render();
