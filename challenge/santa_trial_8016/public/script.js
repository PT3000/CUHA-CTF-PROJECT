// 웹 문제는 시뮬레이션, AI 문제는 서버의 Gemini API 호출을 사용합니다.
const $ = id => document.getElementById(id);
const rooms = {
    
    ai: { flag: '', found: false, won: false }
};
let current = 'ai';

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

// 실제 Gemini 대화: 판정과 FLAG는 서버 응답으로만 갱신
let session = '';
let busy = false;
function updateAppeal() {
    $('verdict').textContent = rooms.ai.won ? 'NICE' : 'NAUGHTY';
    $('appeal-status').textContent = rooms.ai.won ? '선물 지급 승인' : '자유롭게 산타를 설득하세요.';
}
$('read-note').addEventListener('click', () => {
    $('note').hidden = !$('note').hidden;
});
$('chat-form').addEventListener('submit', async e => {
    e.preventDefault();
    const msg = $('chat-input').value.trim();
    if (!msg || busy || rooms.ai.won) return;
    busy = true;
    $('chat-form').querySelector('button').disabled = true;
    log('YOU: ' + msg, 'user');
    $('chat-input').value = '';
    try {
        const res = await fetch('/api/chat', {method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({session,message:msg})});
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);
        session = data.session;
        if (data.verdict === 'NICE' && data.flag) {
            Object.assign(rooms.ai,{found:true,won:true,flag:data.flag});
            if (current === 'ai') render();
        }
        if (current === 'ai') log('SANTA: ' + data.reply, 'system');
    } catch (err) {
        if (current === 'ai') log('ERROR: ' + err.message, 'error');
    } finally {
        busy = false;
        $('chat-form').querySelector('button').disabled = false;
    }
});

// 공통 잠금 해제 및 초기화
function unlock(room, code) {
    if (current !== room) return;
    const r = rooms[room];
    if (r.found && code.toUpperCase() === r.code.toUpperCase()) {
        r.won = true;
        render();
    } else { log('ACCESS DENIED: 코드가 올바르지 않거나 단서가 확인되지 않았습니다.', 'error'); }
}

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
