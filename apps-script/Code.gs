/**
 * 생기부 도우미 — 키워드 몇 개로 생활기록부 문장 초안을 만드는 웹앱
 * 구글 스프레드시트 + Apps Script + Gemini API
 *
 * 학생은 이름 없이 학번(예: 20315 = 2학년 3반 15번)으로만 관리합니다.
 * 항목 순서: 자율·자치활동 → 동아리활동 → 진로활동 → 체육교과세특 → 행동특성 및 종합의견
 * 시트: 학생명단, 활동, 키워드, 스타일예시, 기록, 일괄작성
 */

// ===================== 기본 설정 =====================
// GitHub Pages에 올린 아이콘 주소 (예: https://아이디.github.io/school-record/icons/icon-192.png). 비우면 기본 아이콘.
const FAVICON_URL = '';
const SCHEMA_VERSION = '5';   // 시트 구조가 바뀌면 숫자를 올림 → 웹앱 첫 접속 때 한 번만 점검
const SETTINGS_VERSION = 2;   // 기본 분량이 바뀌면 숫자를 올림 → 이전에 저장한 분량 초기화

const SHEET = {
  STUDENTS: '학생명단',
  ACTIVITIES: '활동',
  KEYWORDS: '키워드',
  STYLE: '스타일예시',
  RECORDS: '기록',
  BATCH: '일괄작성'
};

// 모델 이름이 바뀌어도 동작하도록 차례로 시도합니다. (설정에서 첫 번째 모델 변경 가능)
const MODEL_FALLBACKS = ['gemini-3.5-flash', 'gemini-3.6-flash', 'gemini-2.5-flash'];

// 이 순서가 화면·시트·복사 순서가 됩니다. (한글 1자 = 3바이트)
const CATEGORIES = {
  auto: {
    name: '자율·자치활동',
    maxBytes: 1500,
    guide:
      '학급·학교 자치활동, 행사, 캠페인, 학급 역할 등 자율·자치활동에서의 참여 내용과 역할, 기여, 배운 점을 서술. ' +
      '활동명(주제)과 학생의 구체적 역할·행동을 드러냄.'
  },
  club: {
    name: '동아리활동',
    maxBytes: 1500,
    guide:
      '동아리(학교스포츠클럽 포함) 활동에서의 참여 태도, 맡은 역할, 기능 향상 과정, 협력과 리더십, 후배 지도, 대회·행사 준비 과정을 서술. ' +
      '동아리명과 구체적 활동 장면을 연결하고, 꾸준한 참여로 나타난 변화를 드러냄.'
  },
  career: {
    name: '진로활동',
    maxBytes: 1500,
    guide:
      '진로 탐색 활동, 진로 검사, 직업 체험, 진로 관련 탐구 등에서 드러난 관심 분야, 탐색 과정, 자기 이해, 진로 설계의 변화를 서술. ' +
      '구체적 활동과 그 후의 생각·행동 변화를 연결.'
  },
  pe: {
    name: '체육교과세특',
    maxBytes: 1500,
    guide:
      '체육 교과 세부능력 및 특기사항. 수업 중 관찰된 운동 수행 능력, 스포츠 경기 참여 태도, ' +
      '건강·체력 관리, 협력과 페어플레이, 전략 이해, 연습을 통한 향상 과정을 구체적 활동과 연결해 서술. ' +
      '"무엇을 했고(활동) → 어떻게 했으며(과정·태도) → 무엇이 성장했는지(변화)" 흐름을 따름.'
  },
  behavior: {
    name: '행동특성 및 종합의견',
    maxBytes: 900,
    guide:
      '학교생활 전반에서 관찰된 인성, 학습 태도, 교우 관계, 책임감, 배려, 리더십, 자기관리를 종합적으로 서술. ' +
      '특정 교과 성취보다 인성과 성장 가능성 중심. 장점은 구체적 사례로 뒷받침하고, 보완점은 성장 가능성과 함께 긍정적으로 표현.'
  }
};
const CAT_ORDER = Object.keys(CATEGORIES);

const COMMON_RULES = [
  '학교생활기록부 기재 문장으로 작성한다.',
  '모든 문장은 "~함.", "~임.", "~음.", "~보임." 같은 명사형 종결로 끝낸다.',
  '학생 이름, "이 학생은", "학생은" 같은 주어를 쓰지 않는다.',
  '입력된 활동, 키워드, 메모에 있는 사실만 사용한다. 없는 활동, 수치, 수상, 일화를 지어내지 않는다.',
  '활동 설명은 학급·학년 전체가 함께 한 공통 내용이므로, 그대로 옮기지 말고 이 학생의 관찰 내용과 연결해 개별화한다.',
  '교외 수상, 자격증·인증, 어학시험 점수, 부모의 직업·사회경제적 지위, 사교육, 특정 대학·기관·상호명, 논문 등 기재 금지 사항을 쓰지 않는다.',
  '"매우", "탁월한", "최고의" 같은 과장 표현을 남발하지 않고 관찰 가능한 행동으로 보여준다.',
  '한 문단으로 작성하고 줄바꿈, 제목, 글머리표, 마크다운, 따옴표를 쓰지 않는다.',
  '영어 약어보다 우리말 표현을 우선한다(예: PAPS → 학생건강체력평가).'
];

const STUDENT_HEADERS = ['학번', '학년', '반', '번호'];
const RECORD_HEADERS = ['수정일시', '학년', '반', '번호', '학번', '항목코드', '항목', '입력 키워드', '메모', '생성 문장', '글자수', '바이트', '활동'];
const BATCH_HEADERS = ['학번', '항목코드(auto/club/career/pe/behavior)', '키워드·메모', '활동명(쉼표로 구분, 선택)',
  '목표 바이트(비우면 기본)', '생성 문장', '글자수', '바이트', '상태'];

// ===================== 웹앱 / 메뉴 =====================
function doGet() {
  const props = PropertiesService.getScriptProperties();
  if (props.getProperty('SCHEMA_VERSION') !== SCHEMA_VERSION) {
    ensureSheets_();
    props.setProperty('SCHEMA_VERSION', SCHEMA_VERSION);
  }
  // 첫 화면 데이터를 페이지에 함께 실어 보내서 서버 왕복을 한 번 줄임
  const t = HtmlService.createTemplateFromFile('Index');
  t.initJson = JSON.stringify(getInitData()).replace(/</g, '\\u003c');
  const out = t.evaluate()
    .setTitle('School Record')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
  if (FAVICON_URL) out.setFaviconUrl(FAVICON_URL);
  return out;
}

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('📝 생기부 도우미')
    .addItem('① 초기 설정 (시트 만들기·정리)', 'setupSheets')
    .addItem('② Gemini API 키 등록', 'promptApiKey')
    .addSeparator()
    .addItem('일괄작성 시트 실행 (빈 행 생성)', 'runBatch')
    .addItem('일괄작성 결과 → 기록 시트로 저장', 'batchToRecords')
    .addToUi();
}

// ===================== 초기 설정 =====================
function setupSheets() {
  ensureSheets_();
  PropertiesService.getScriptProperties().setProperty('SCHEMA_VERSION', SCHEMA_VERSION);
  SpreadsheetApp.getUi().alert('시트를 점검·정리했습니다. API 키가 없으면 메뉴 ② 에서 등록하세요.');
}

/** 없는 시트는 만들고, 이전 버전 시트는 새 구조에 맞게 바꾸고, 항목 순서로 정렬합니다. */
function ensureSheets_() {
  const ss = SpreadsheetApp.getActive();

  // --- 학생명단: 이전 버전(학년·반·번호·이름) → 학번 구조로 변환 ---
  let st = ss.getSheetByName(SHEET.STUDENTS);
  if (st && String(st.getRange(1, 1).getValue()).trim() === '학년') {
    const rows = readRows_(st)
      .filter(r => r[0] && r[1] && r[2])
      .map(r => [makeId_(r[0], r[1], r[2]), Number(r[0]), Number(r[1]), Number(r[2])]);
    st.clear();
    writeHeader_(st, STUDENT_HEADERS);
    if (rows.length) st.getRange(2, 1, rows.length, 4).setValues(rows);
  }
  st = makeSheet_(ss, SHEET.STUDENTS, STUDENT_HEADERS, []);
  st.getRange('A:A').setNumberFormat('@');

  const act = makeSheet_(ss, SHEET.ACTIVITIES, ['ID', '항목코드', '활동명', '시기', '활동 내용(공통 설명)'], [
    [newId_(), 'auto', '학급대항전', '2026.10.', '학급별 피구·줄다리기 경기를 학생 자치회 주관으로 준비하고 운영함.'],
    [newId_(), 'club', '남자배구부(학교스포츠클럽)', '2026.3.~2026.12.', '주 2회 기본기 훈련과 연습 경기, 교육감배 대회 준비.'],
    [newId_(), 'pe', '배구 단원', '2026.4.~6.', '언더핸드·오버핸드 패스, 서브, 리시브 기능 연습 후 학급 리그전 진행.']
  ]);
  sortRowsByCategory_(act, 1);

  const kw = makeSheet_(ss, SHEET.KEYWORDS, ['항목코드', '분류', '키워드(쉼표로 구분)'], [
    ['auto', '역할', '학급 임원, 1인 1역, 기획, 진행, 홍보, 응원 주도, 질서 유지, 의견 조율, 준비물 관리'],
    ['auto', '태도', '적극적 참여, 책임감, 공동체 의식, 배려, 솔선수범'],
    ['club', '역할', '주장, 부주장, 후배 지도, 훈련 준비, 경기 분석, 팀 분위기 주도'],
    ['club', '수행', '기본기 향상, 포지션 이해, 팀 전술 이해, 꾸준한 출석, 자율 연습'],
    ['club', '태도', '성실함, 협동, 책임감, 스포츠맨십, 끈기, 배려'],
    ['career', '관심', '스포츠 분야, 체육교사, 운동처방, 스포츠 트레이너, 의료·보건, 공학, 예술, 미정'],
    ['career', '과정', '자기 이해 깊어짐, 관심 분야 구체화, 정보 탐색 꾸준함, 진로 계획 수정'],
    ['pe', '수행', '기본기 정확, 경기 운영 이해, 전략 수립, 연습으로 향상, 기능 향상 폭 큼, 동작 분석, 체력 목표 설정'],
    ['pe', '태도', '페어플레이, 협력, 배려, 리더십, 적극적 참여, 친구 도움, 규칙 준수, 끈기, 안전 의식'],
    ['behavior', '인성', '배려심, 책임감, 성실함, 정직함, 예의 바름, 공감 능력, 봉사 정신'],
    ['behavior', '학습·생활', '자기주도적, 집중력, 꾸준함, 시간 관리, 질문 많음, 맡은 일 끝까지'],
    ['behavior', '관계', '교우 관계 원만, 갈등 중재, 소외 친구 챙김, 리더십, 협동, 분위기 메이커']
  ]);
  if (!readRows_(kw).some(r => String(r[0]).trim() === 'club')) {
    kw.getRange(kw.getLastRow() + 1, 1, 3, 3).setValues([
      ['club', '역할', '주장, 부주장, 후배 지도, 훈련 준비, 경기 분석, 팀 분위기 주도'],
      ['club', '수행', '기본기 향상, 포지션 이해, 팀 전술 이해, 꾸준한 출석, 자율 연습'],
      ['club', '태도', '성실함, 협동, 책임감, 스포츠맨십, 끈기, 배려']
    ]);
  }
  sortRowsByCategory_(kw, 0);

  const style = makeSheet_(ss, SHEET.STYLE, ['항목코드', '예시 문장 (이름 없이, 선생님 평소 문체)'], [
    ['pe', '배구 수업에서 언더핸드 패스의 정확도가 낮았으나 벽 패스 연습을 스스로 반복하여 경기 중 안정적으로 공을 연결하게 됨.']
  ]);
  sortRowsByCategory_(style, 0);

  // --- 기록: 5번째 열 '학번', 학번 → 항목 순으로 정렬 ---
  const rec = makeSheet_(ss, SHEET.RECORDS, RECORD_HEADERS, []);
  writeHeader_(rec, RECORD_HEADERS);
  rec.getRange('E:E').setNumberFormat('@');
  sortRowsByCategory_(rec, 5, r => makeId_(r[1], r[2], r[3]));

  // --- 일괄작성: 구조가 다르면 이전 시트는 이름을 바꿔 보관하고 새로 만듦 ---
  let batch = ss.getSheetByName(SHEET.BATCH);
  if (batch && String(batch.getRange(1, 1).getValue()).trim() !== '학번') {
    batch.setName(SHEET.BATCH + '(이전 ' + Utilities.formatDate(new Date(), 'Asia/Seoul', 'MMdd HHmm') + ')');
  }
  batch = makeSheet_(ss, SHEET.BATCH, BATCH_HEADERS,
    [['20101', 'pe', '기본기 정확, 친구 도움, 리시브 연습으로 향상', '배구 단원', '', '', '', '', '']]);
  batch.getRange('A:A').setNumberFormat('@');
}

/** 항목 순서(자율→동아리→진로→세특→행특)로 시트 행을 정렬. firstKey 가 있으면 그것을 먼저 비교 */
function sortRowsByCategory_(sh, codeCol, firstKey) {
  const rows = readRows_(sh);
  if (rows.length < 2) return;
  const rank = r => { const i = CAT_ORDER.indexOf(String(r[codeCol]).trim()); return i < 0 ? 99 : i; };
  const sorted = rows.map((r, i) => ({ r, i })).sort((a, b) => {
    if (firstKey) { const ka = firstKey(a.r), kb = firstKey(b.r); if (ka !== kb) return ka < kb ? -1 : 1; }
    return rank(a.r) - rank(b.r) || a.i - b.i;
  }).map(x => x.r);
  sh.getRange(2, 1, sorted.length, sorted[0].length).setValues(sorted);
}

function makeSheet_(ss, name, headers, rows) {
  let sh = ss.getSheetByName(name);
  if (sh) return sh;
  sh = ss.insertSheet(name);
  writeHeader_(sh, headers);
  if (rows.length) sh.getRange(2, 1, rows.length, rows[0].length).setValues(rows);
  return sh;
}

function writeHeader_(sh, headers) {
  sh.getRange(1, 1, 1, headers.length).setValues([headers])
    .setFontWeight('bold').setBackground('#1f4e79').setFontColor('#ffffff');
  sh.setFrozenRows(1);
}

function promptApiKey() {
  const ui = SpreadsheetApp.getUi();
  const res = ui.prompt('Gemini API 키 등록',
    'Google AI Studio(aistudio.google.com)에서 발급한 키를 붙여넣으세요.\n키는 스크립트 속성에 저장되며 시트에는 보이지 않습니다.',
    ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  const key = res.getResponseText().trim();
  if (!key) return ui.alert('키가 비어 있습니다.');
  PropertiesService.getScriptProperties().setProperty('GEMINI_API_KEY', key);
  ui.alert('저장했습니다.');
}

// ===================== 웹앱에서 부르는 함수 =====================
/** 화면에 필요한 모든 데이터를 한 번에 (학생·기록·활동·키워드·설정) */
function getInitData() {
  const ss = SpreadsheetApp.getActive();
  const props = PropertiesService.getScriptProperties();
  const settings = getSettings_();

  const keywords = {};
  readRows_(ss.getSheetByName(SHEET.KEYWORDS)).forEach(r => {
    const code = String(r[0]).trim(); if (!code) return;
    (keywords[code] = keywords[code] || []).push({
      group: String(r[1]),
      items: String(r[2]).split(',').map(s => s.trim()).filter(Boolean)
    });
  });

  // 기록: {학번: {항목코드: {t: 문장, u: 수정일시}}}
  const records = {};
  readRows_(ss.getSheetByName(SHEET.RECORDS)).forEach(r => {
    if (!r[1] || !r[9] || !CATEGORIES[r[5]]) return;
    const id = makeId_(r[1], r[2], r[3]);
    (records[id] = records[id] || {})[r[5]] = { t: String(r[9]), u: fmtDate_(r[0]) };
  });

  const cats = CAT_ORDER.map(k => ({ code: k, name: CATEGORIES[k].name, maxBytes: maxBytesOf_(k, settings) }));

  return {
    students: getStudents_(),
    records, keywords, categories: cats,
    activities: getActivities(),
    model: settings.model || MODEL_FALLBACKS[0],
    hasKey: !!props.getProperty('GEMINI_API_KEY')
  };
}

function saveSettings(s) {
  const props = PropertiesService.getScriptProperties();
  const cur = getSettings_();
  if (s.model) cur.model = s.model.trim();
  if (s.maxBytes) cur.maxBytes = s.maxBytes;
  if (s.resetBytes) delete cur.maxBytes;
  props.setProperty('SETTINGS', JSON.stringify(cur));
  if (s.apiKey) props.setProperty('GEMINI_API_KEY', s.apiKey.trim());
  return CAT_ORDER.map(k => ({ code: k, name: CATEGORIES[k].name, maxBytes: maxBytesOf_(k, cur) }));
}

// ---------- 학생 (학번) ----------
function getStudents_() {
  return readRows_(SpreadsheetApp.getActive().getSheetByName(SHEET.STUDENTS))
    .map(r => parseId_(r[0]))
    .filter(Boolean)
    .sort((a, b) => a.id < b.id ? -1 : 1);
}

function writeStudents_(list) {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET.STUDENTS);
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, Math.max(4, sh.getLastColumn())).clearContent();
  const rows = list.sort((a, b) => a.id < b.id ? -1 : 1).map(s => [s.id, s.grade, s.cls, s.num]);
  if (rows.length) sh.getRange(2, 1, rows.length, 4).setValues(rows);
}

/** ids = ['20101',...], replace = true 면 기존 명단을 지우고 새로 등록 → 새 명단 반환 */
function importStudents(ids, replace) {
  const parsed = ids.map(parseId_).filter(Boolean);
  if (!parsed.length) throw new Error('읽을 수 있는 학번이 없습니다. 예) 20315 (2학년 3반 15번)');
  const map = {};
  if (!replace) getStudents_().forEach(s => map[s.id] = s);
  parsed.forEach(s => map[s.id] = s);
  writeStudents_(Object.keys(map).map(k => map[k]));
  return getStudents_();
}

function deleteStudents(ids) {
  const set = {}; ids.forEach(id => set[String(id)] = true);
  writeStudents_(getStudents_().filter(s => !set[s.id]));
  return getStudents_();
}

// ---------- 활동 등록 ----------
function getActivities() {
  const list = {};
  CAT_ORDER.forEach(k => list[k] = []);
  readRows_(SpreadsheetApp.getActive().getSheetByName(SHEET.ACTIVITIES)).forEach(r => {
    const code = String(r[1]).trim();
    if (!r[2] || !list[code]) return;
    list[code].push({ id: String(r[0]), name: String(r[2]), period: String(r[3] || ''), desc: String(r[4] || '') });
  });
  return list;
}

/** a = {id?, category, name, period, desc} — id 가 있으면 수정, 없으면 추가 */
function saveActivity(a) {
  if (!a.name || !CATEGORIES[a.category]) throw new Error('항목과 활동명을 입력하세요.');
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET.ACTIVITIES);
  const row = [a.id || newId_(), a.category, a.name.trim(), (a.period || '').trim(), (a.desc || '').trim()];
  if (a.id) {
    const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(r => String(r[0]));
    const i = ids.indexOf(String(a.id));
    if (i > 0) { sh.getRange(i + 1, 1, 1, 5).setValues([row]); return getActivities(); }
  }
  sh.appendRow(row);
  return getActivities();
}

function deleteActivity(id) {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET.ACTIVITIES);
  const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues().map(r => String(r[0]));
  const i = ids.indexOf(String(id));
  if (i > 0) sh.deleteRow(i + 1);
  return getActivities();
}

// ---------- 문장 생성 ----------
/**
 * p = { category, activityIds:[], keywords:[], memo, targetBytes, tone,
 *       previous?, instruction? }   // previous+instruction 이면 다듬기
 */
function generateRecord(p) {
  const cat = CATEGORIES[p.category];
  if (!cat) throw new Error('알 수 없는 항목입니다.');
  const target = Number(p.targetBytes) || maxBytesOf_(p.category, getSettings_());

  let prompt;
  if (p.previous && p.instruction) {
    prompt = buildRefinePrompt_(cat, p.previous, p.instruction, target);
  } else {
    const acts = (getActivities()[p.category] || []).filter(a => (p.activityIds || []).indexOf(a.id) >= 0);
    prompt = buildPrompt_(p.category, cat, acts, p.keywords || [], p.memo || '', target, p.tone);
  }

  let text = cleanText_(callGemini_(prompt));

  // 바이트를 넘으면 한 번만 줄이기 (속도 우선)
  if (neisBytes_(text) > target) {
    const shrink = Math.floor(target * 0.9);
    text = cleanText_(callGemini_(buildRefinePrompt_(cat, text,
      '현재 ' + neisBytes_(text) + '바이트로 너무 길다. 핵심을 유지하며 약 ' + charsFor_(shrink) + '자(공백 포함)로 줄여 줘.', shrink)));
  }
  return { text, chars: text.length, bytes: neisBytes_(text) };
}

// ---------- 기록 저장 ----------
/** r = {id, category, keywords?, memo?, activities?, text, keepMeta?} → 저장 시각 반환 */
function saveRecord(r) {
  const s = parseId_(r.id);
  if (!s) throw new Error('학번이 올바르지 않습니다: ' + r.id);
  if (!CATEGORIES[r.category]) throw new Error('알 수 없는 항목입니다.');
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = SpreadsheetApp.getActive().getSheetByName(SHEET.RECORDS);
    const last = sh.getLastRow();
    // 학년·반·번호·학번·항목코드 열만 읽어서 빠르게 찾기
    const keys = last > 1 ? sh.getRange(2, 2, last - 1, 5).getValues() : [];
    const now = new Date();
    const text = String(r.text || '').trim();
    const row = [now, s.grade, s.cls, s.num, s.id, r.category, CATEGORIES[r.category].name,
      (r.keywords || []).join(', '), r.memo || '', text, text.length, neisBytes_(text), (r.activities || []).join(', ')];

    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (Number(k[0]) === s.grade && Number(k[1]) === s.cls && Number(k[2]) === s.num && k[4] === r.category) {
        if (r.keepMeta) {
          const old = sh.getRange(i + 2, 8, 1, 6).getValues()[0];
          row[7] = old[0]; row[8] = old[1]; row[12] = old[5];
        }
        sh.getRange(i + 2, 1, 1, row.length).setValues([row]);
        return fmtDate_(now);
      }
    }
    sh.getRange(last + 1, 1, 1, row.length).setValues([row]);
    return fmtDate_(now);
  } finally {
    lock.releaseLock();
  }
}

// ===================== 일괄 작성 (시트에서) =====================
function runBatch() {
  const start = Date.now();
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET.BATCH);
  const data = sh.getDataRange().getValues();
  const acts = getActivities();
  let doneCount = 0, left = 0;

  for (let i = 1; i < data.length; i++) {
    const [id, code, input, actNames, tgt, result] = data[i];
    const c = String(code).trim();
    if (!id || !c || (!input && !actNames) || result) continue;
    if (Date.now() - start > 4.5 * 60 * 1000) { left++; continue; } // 6분 제한 대비

    try {
      if (!CATEGORIES[c]) throw new Error('항목코드 확인');
      const names = String(actNames || '').split(',').map(s => s.trim()).filter(Boolean);
      const ids = (acts[c] || []).filter(a => names.indexOf(a.name) >= 0).map(a => a.id);
      const res = generateRecord({ category: c, activityIds: ids, keywords: [], memo: String(input || ''), targetBytes: tgt });
      sh.getRange(i + 1, 6, 1, 4).setValues([[res.text, res.chars, res.bytes, '완료']]);
      doneCount++;
    } catch (e) {
      sh.getRange(i + 1, 9).setValue('오류: ' + e.message);
    }
    SpreadsheetApp.flush();
  }
  SpreadsheetApp.getUi().alert(doneCount + '건 생성 완료' + (left ? `\n시간 제한으로 ${left}건 남음 → 한 번 더 실행하세요.` : ''));
}

function batchToRecords() {
  const sh = SpreadsheetApp.getActive().getSheetByName(SHEET.BATCH);
  const data = sh.getDataRange().getValues();
  let n = 0;
  for (let i = 1; i < data.length; i++) {
    const [id, code, input, actNames, , text] = data[i];
    const c = String(code).trim();
    if (!text || !CATEGORIES[c] || !parseId_(id)) continue;
    saveRecord({
      id: String(id), category: c, keywords: [], memo: input, text: String(text),
      activities: String(actNames || '').split(',').map(s => s.trim()).filter(Boolean)
    });
    n++;
  }
  SpreadsheetApp.getUi().alert(n + '건을 기록 시트에 저장했습니다.');
}

// ===================== 프롬프트 =====================
function buildPrompt_(code, cat, acts, keywords, memo, target, tone) {
  const examples = readRows_(SpreadsheetApp.getActive().getSheetByName(SHEET.STYLE))
    .filter(r => String(r[0]).trim() === code && r[1])
    .slice(0, 5).map(r => '- ' + r[1]).join('\n');

  const toneText = {
    concise: '담백하고 간결하게, 핵심 관찰 위주로.',
    detailed: '구체적인 장면과 행동이 그려지도록 자세하게.',
    growth: '처음 모습에서 변화·성장한 과정이 드러나도록.'
  }[tone] || '구체적이고 자연스럽게.';

  const actText = acts.length
    ? acts.map(a => '- ' + a.name + (a.period ? '(' + a.period + ')' : '') + (a.desc ? ': ' + a.desc : '')).join('\n')
    : '(없음)';

  const chars = charsFor_(target);
  return [
    '너는 대한민국 중학교 교사로서 학교생활기록부 문장을 작성한다.',
    '',
    '[작성 항목] ' + cat.name,
    '[항목 안내] ' + cat.guide,
    '',
    '[작성 규칙]',
    COMMON_RULES.map(r => '- ' + r).join('\n'),
    '- 분량: 공백 포함 약 ' + Math.round(chars * 0.85) + '~' + chars + '자 (나이스 ' + target + '바이트 이내). 입력 정보가 적으면 억지로 늘리지 말고 짧게 쓴다.',
    '- 문체: ' + toneText,
    examples ? '\n[선생님 문체 예시 — 문체만 참고하고 내용은 베끼지 말 것]\n' + examples : '',
    '',
    '[참여 활동]\n' + actText,
    '[관찰 키워드] ' + (keywords.length ? keywords.join(', ') : '(없음)'),
    '[교사 메모] ' + (memo || '(없음)'),
    '',
    '위 정보만으로 기재 문장 하나의 문단을 출력해. 참여 활동이 여러 개면 자연스럽게 이어서 쓴다. 설명이나 머리말 없이 문장만 출력.'
  ].join('\n');
}

function buildRefinePrompt_(cat, prev, instruction, target) {
  return [
    '다음은 중학교 학교생활기록부 "' + cat.name + '" 문장이다.',
    '[작성 규칙]',
    COMMON_RULES.map(r => '- ' + r).join('\n'),
    '- 분량: 공백 포함 약 ' + charsFor_(target) + '자 이내 (나이스 ' + target + '바이트 이내).',
    '',
    '[원문]', prev,
    '',
    '[수정 요청] ' + instruction,
    '',
    '원문에 없는 사실은 추가하지 말고, 수정된 문장만 출력해.'
  ].join('\n');
}

// ===================== Gemini 호출 =====================
function callGemini_(prompt) {
  const props = PropertiesService.getScriptProperties();
  const key = props.getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('Gemini API 키가 없습니다. 설정에서 등록하세요.');

  // 설정한 모델 → 이전에 성공한 모델 → 예비 모델 순서 (없는 모델을 매번 거치지 않도록)
  const settings = getSettings_();
  const models = [settings.model, props.getProperty('WORKING_MODEL')].concat(MODEL_FALLBACKS)
    .filter((m, i, a) => m && a.indexOf(m) === i);

  let lastErr = '';
  for (const model of models) {
    // 생각(thinking) 단계를 최소로 줄여 응답 속도를 높임. 지원 안 하면 빼고 다시 시도.
    for (const useThinkCfg of [true, false]) {
      const think = useThinkCfg ? thinkingConfig_(model) : null;
      if (!useThinkCfg && !thinkingConfig_(model)) break;
      const gen = { temperature: 0.7, maxOutputTokens: 2048 };
      if (think) gen.thinkingConfig = think;

      const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent', {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-goog-api-key': key },
        muteHttpExceptions: true,
        payload: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig: gen })
      });
      const code = res.getResponseCode();
      const body = res.getContentText();

      if (code === 400 && think && /think/i.test(body)) continue;      // 설정만 빼고 재시도
      if (code === 404) { lastErr = model + ' 모델 없음'; break; }      // 다음 모델
      if (code === 429) throw new Error('요청이 너무 많습니다(무료 한도). 잠시 후 다시 시도하세요.');
      if (code !== 200) throw new Error('Gemini 오류 ' + code + ': ' + body.slice(0, 200));

      const json = JSON.parse(body);
      const parts = (((json.candidates || [])[0] || {}).content || {}).parts || [];
      const text = parts.filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
      if (!text) throw new Error('빈 응답이 왔습니다. 다시 시도하세요.');
      if (props.getProperty('WORKING_MODEL') !== model) props.setProperty('WORKING_MODEL', model);
      return text;
    }
  }
  throw new Error('사용 가능한 모델을 찾지 못했습니다 (' + lastErr + '). 설정에서 모델 이름을 확인하세요.');
}

function thinkingConfig_(model) {
  if (/^gemini-2\.5/.test(model)) return { thinkingBudget: model.indexOf('pro') >= 0 ? 128 : 0 };
  if (/^gemini-[3-9]/.test(model)) return { thinkingLevel: 'minimal' };
  return null;
}

// ===================== 유틸 =====================
/** 학번 → {id, grade, cls, num}. 5자리(학년1+반2+번호2) 또는 4자리(학년1+반1+번호2) */
function parseId_(v) {
  const s = String(v == null ? '' : v).replace(/\D/g, '');
  let g, c, n;
  if (s.length === 5) { g = +s[0]; c = +s.slice(1, 3); n = +s.slice(3); }
  else if (s.length === 4) { g = +s[0]; c = +s[1]; n = +s.slice(2); }
  else return null;
  if (g < 1 || g > 6 || c < 1 || n < 1) return null;
  return { id: makeId_(g, c, n), grade: g, cls: c, num: n };
}

function makeId_(g, c, n) {
  return String(Number(g)) + ('0' + Number(c)).slice(-2) + ('0' + Number(n)).slice(-2);
}

function getSettings_() {
  const props = PropertiesService.getScriptProperties();
  const s = JSON.parse(props.getProperty('SETTINGS') || '{}');
  if (s.v !== SETTINGS_VERSION) {        // 기본 분량이 바뀐 버전이면 저장된 분량을 새 기본값으로
    delete s.maxBytes; s.v = SETTINGS_VERSION;
    props.setProperty('SETTINGS', JSON.stringify(s));
  }
  return s;
}

function maxBytesOf_(code, settings) {
  return (settings.maxBytes && Number(settings.maxBytes[code])) || CATEGORIES[code].maxBytes;
}

// 바이트 → AI에게 알려줄 대략의 글자 수 (한글 3바이트, 공백·문장부호 1바이트 섞인 평균 약 2.75)
function charsFor_(bytes) {
  return Math.floor(bytes / 2.75);
}

function fmtDate_(d) {
  return Utilities.formatDate(new Date(d), 'Asia/Seoul', 'MM/dd HH:mm');
}

function newId_() {
  return 'A' + Date.now().toString(36) + Math.floor(Math.random() * 1000);
}

function readRows_(sh) {
  if (!sh || sh.getLastRow() < 2) return [];
  return sh.getRange(2, 1, sh.getLastRow() - 1, sh.getLastColumn()).getValues();
}

function cleanText_(t) {
  return String(t)
    .replace(/[*#>`"“”]/g, '')
    .replace(/^\s*[-•]\s*/gm, '')
    .replace(/\s*\n+\s*/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// NEIS 기준: 한글 3바이트, 영문·숫자·공백·기호 1바이트, 줄바꿈 2바이트
function neisBytes_(t) {
  let b = 0;
  for (const ch of String(t)) {
    if (ch === '\n') b += 2;
    else b += ch.charCodeAt(0) > 127 ? 3 : 1;
  }
  return b;
}
