const app = document.querySelector('#app');
const tokenKey = 'carenote_token';
const sections = ['Chief complaint', 'Duration', 'Symptoms', 'Observations', 'Tests advised', 'Follow-up'];
let token = localStorage.getItem(tokenKey) || '';
let user = null;
let currentPage = 'dashboard';
let patientsCache = [];
let draftSections = null;
let draftRaw = '';
let localDemo = !['localhost', '127.0.0.1'].includes(location.hostname) || new URLSearchParams(location.search).get('demo') === '1';
const demoStoreKey = 'carenote_browser_demo';

function getDemoStore() {
  try { return JSON.parse(localStorage.getItem(demoStoreKey) || '{"user":null,"patients":[],"notes":[]}'); }
  catch { return { user: null, patients: [], notes: [] }; }
}
function setDemoStore(data) { localStorage.setItem(demoStoreKey, JSON.stringify(data)); }
function staticApi(path, options = {}) {
  const requestUrl = new URL(path, location.origin);
  path = requestUrl.pathname;
  const method = options.method || 'GET';
  let body = {};
  try { body = options.body ? JSON.parse(options.body) : {}; } catch {}
  const store = getDemoStore();
  const fail = message => { throw new Error(message); };
  if (path === '/auth/register' && method === 'POST') {
    if (store.user?.email === String(body.email).toLowerCase()) fail('An account with this email already exists');
    store.user = { name: body.name, email: String(body.email).toLowerCase(), role: body.role || 'Doctor' };
    setDemoStore(store); return { access_token: 'local-demo-session', token_type: 'bearer', user: store.user };
  }
  if (path === '/auth/me') return store.user || fail('Register a browser demo account first');
  if (path === '/patients' && method === 'GET') {
    const q = (requestUrl.searchParams.get('q') || '').toLowerCase();
    return store.patients.filter(p => p.name.toLowerCase().includes(q)).map(p => ({ ...p, consultations: store.notes.filter(n => n.patient_id === p.id).length }));
  }
  if (path === '/patients' && method === 'POST') {
    const p = { ...body, id: Math.max(0, ...store.patients.map(item => item.id)) + 1, created_at: new Date().toISOString() }; store.patients.unshift(p); setDemoStore(store); return p;
  }
  let match = path.match(/^\/patients\/(\d+)(?:\/timeline)?$/);
  if (match && path.endsWith('/timeline')) return store.notes.filter(n => n.patient_id === Number(match[1])).sort((a,b) => b.created_at.localeCompare(a.created_at));
  if (match && method === 'PUT') { const index=store.patients.findIndex(p=>p.id===Number(match[1])); if(index<0)fail('Patient not found');store.patients[index]={...store.patients[index],...body};setDemoStore(store);return store.patients[index]; }
  if (match && method === 'DELETE') { store.patients=store.patients.filter(p=>p.id!==Number(match[1]));store.notes=store.notes.filter(n=>n.patient_id!==Number(match[1]));setDemoStore(store);return null; }
  if (path === '/notes/generate' && method === 'POST') {
    const raw = String(body.raw_text || ''); const result = Object.fromEntries(sections.map(s => [s, 'Not specified']));
    result['Chief complaint'] = raw.split(/[.!?\n]/)[0]?.trim().slice(0,300) || 'Not specified';
    const patterns = { 'Duration': /\b(?:for|since)\s+[^,.]+/i, 'Observations': /\b(?:BP|blood pressure|pulse|temperature|SpO2)\s+(?:is\s+)?[^,.]+/i, 'Tests advised': /\b(?:test|tests|blood test|x-ray|scan)\s+(?:advised|ordered|recommended)[^,.]*/i, 'Follow-up': /\bfollow[- ]?up\s+(?:after|in|on)[^,.]+/i };
    for (const [label, pattern] of Object.entries(patterns)) result[label] = raw.match(pattern)?.[0]?.trim() || 'Not specified';
    return { sections: result, mode: 'demonstration', message: 'Browser demonstration extraction only. Review every field; no AI provider is connected.' };
  }
  if (path === '/notes' && method === 'GET') {
    const q = (requestUrl.searchParams.get('q') || '').toLowerCase(); const status = requestUrl.searchParams.get('status_filter') || '';
    return store.notes.filter(n => (!q || n.patient.toLowerCase().includes(q) || n.content.toLowerCase().includes(q)) && (!status || n.status===status)).sort((a,b)=>b.created_at.localeCompare(a.created_at));
  }
  if (path === '/notes' && method === 'POST') { const patient=store.patients.find(p=>p.id===body.patient_id);if(!patient)fail('Patient not found');const n={...body,id:Math.max(0,...store.notes.map(item=>item.id))+1,patient:patient.name,status:'Draft',created_at:new Date().toISOString()};store.notes.unshift(n);setDemoStore(store);return n; }
  match = path.match(/^\/notes\/(\d+)(?:\/(approve|pdf))?$/);
  if(match){const note=store.notes.find(n=>n.id===Number(match[1]));if(!note)fail('Note not found');if(match[2]==='approve'){note.status='Approved';setDemoStore(store);return note;}if(match[2]==='pdf'){if(note.status!=='Approved')fail('Only approved notes can be exported');return note;}if(method==='PUT'){Object.assign(note,body);setDemoStore(store);return note;}if(method==='DELETE'){if(note.status==='Approved')fail('Approved notes cannot be deleted');store.notes=store.notes.filter(n=>n.id!==note.id);setDemoStore(store);return null;}return note;}
  fail('This feature requires the CareNote API server.');
}

async function api(path, options = {}) {
  if (localDemo) return staticApi(path, options);
  const headers = { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...(token ? { Authorization: `Bearer ${token}` } : {}), ...options.headers };
  let response;
  try { response = await fetch(`/api${path}`, { ...options, headers, signal: AbortSignal.timeout(25000) }); }
  catch (error) { throw new Error(error.name === 'TimeoutError' ? 'Request timed out. Please try again.' : 'Cannot reach CareNote. Check that the server is running.'); }
  if (!response.ok) {
    let detail = 'Something went wrong.';
    try { const body = await response.json(); detail = body.detail || detail; } catch {}
    if (response.status === 401 && token) { signOut(); }
    throw new Error(detail);
  }
  if (response.status === 204) return null;
  return response.json();
}
function esc(value = '') { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function toast(message) { const el = document.querySelector('#toast'); el.textContent = message; el.classList.add('show'); setTimeout(() => el.classList.remove('show'), 3000); }
function logo(light = false) { return `<div class="brand"><span class="brand-mark">C</span><span>CareNote<span style="color:${light ? '#9ee8df' : 'var(--teal)'}"> AI</span></span></div>`; }
function renderAuth(mode = 'login') {
  const signup = mode === 'register';
  app.innerHTML = `<main class="auth-wrap"><section class="auth-aside">${logo(true)}<div><h1>Clinical notes,<br>clearly.</h1><p>Spend less time on documentation and more time focused on your patients.</p><p class="safety">AI ASSISTS. DOCTOR DECIDES.</p></div><div class="auth-side-foot">A documentation assistant for healthcare professionals.</div></section><section class="auth-panel"><form class="auth-card" id="auth-form"><div class="mobile-brand">${logo()}</div><h2>${signup ? 'Create your account' : 'Welcome back'}</h2><p class="subtle">${signup ? 'Start a secure workspace for your clinical notes.' : 'Sign in to continue to your workspace.'}</p>${signup ? `<div class="field"><label for="name">Full name</label><input id="name" name="name" autocomplete="name" required minlength="2" placeholder="Dr. Alex Morgan"></div>` : ''}<div class="field"><label for="email">Work email</label><input id="email" name="email" type="email" autocomplete="email" required placeholder="you@clinic.com"></div><div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="${signup?'new-password':'current-password'}" required minlength="${signup?'10':'1'}" placeholder="${signup?'At least 10 characters':'Enter your password'}"></div>${signup ? `<div class="field"><label for="role">Role</label><select id="role" name="role"><option>Doctor</option><option>Administrator</option></select></div>` : ''}<button class="btn btn-teal full" type="submit">${signup?'Create account':'Sign in'}</button><p class="subtle" style="text-align:center;margin-top:20px">${signup?'Already have an account?':'New to CareNote?'} <button class="link-button" type="button" id="auth-switch">${signup?'Sign in':'Create account'}</button></p><p class="subtle" style="font-size:11px;text-align:center;margin-top:30px">${localDemo?'Browser demo only: data stays in this browser and is not secure for real patient records.':'Your workspace is private. Never use this demonstration environment with real patient data.'}</p></form></section></main>`;
  document.querySelector('#auth-switch').onclick = () => renderAuth(signup ? 'login' : 'register');
  document.querySelector('#auth-form').onsubmit = async e => {
    e.preventDefault(); const fd = new FormData(e.currentTarget); const button = e.currentTarget.querySelector('button[type=submit]'); button.disabled = true; button.textContent = 'Please wait…';
    try {
      let result;
      if (signup) result = await api('/auth/register', { method: 'POST', body: JSON.stringify({ name: fd.get('name'), email: fd.get('email'), password: fd.get('password'), role: fd.get('role') }) });
      else if (localDemo) { const saved=getDemoStore(); if(!saved.user || saved.user.email!==String(fd.get('email')).toLowerCase()) throw new Error('No matching browser demo account. Create an account first.'); result={access_token:'local-demo-session',user:saved.user}; }
      else { const form = new URLSearchParams({ username: fd.get('email'), password: fd.get('password') }); result = await fetch(`/api/auth/login`, { method:'POST', headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:form }).then(async r => { const b=await r.json(); if(!r.ok) throw new Error(b.detail || 'Unable to sign in'); return b; }); }
      token = result.access_token; user = result.user; localStorage.setItem(tokenKey, token); renderApp();
    } catch (err) { toast(err.message); button.disabled = false; button.textContent = signup ? 'Create account' : 'Sign in'; }
  };
}
function signOut() { token = ''; user = null; localStorage.removeItem(tokenKey); renderAuth(); }
function shell(content) {
  const initial = (user?.name || 'D').split(' ').map(x=>x[0]).slice(0,2).join('').toUpperCase();
  app.innerHTML = `<div class="app-shell"><header class="topbar"><div style="display:flex;align-items:center;gap:12px"><button class="btn btn-light btn-sm mobile-menu" id="menu-toggle" aria-label="Toggle menu">☰</button>${logo()}</div><div class="top-actions"><span class="doctor-chip"><span class="avatar">${esc(initial)}</span><span class="doctor-name">${esc(user?.name || 'Doctor')} · ${esc(user?.role || 'Doctor')}</span></span><button class="btn btn-light btn-sm" id="logout">Sign out</button></div></header><div class="layout"><aside class="sidebar" id="sidebar"><div class="nav-label">WORKSPACE</div>${[['dashboard','◫','Overview'],['patients','♙','Patients'],['notes','▤','Clinical notes'],['new-note','＋','New consultation']].map(([id,icon,label])=>`<button class="nav-item ${currentPage===id?'active':''}" data-page="${id}"><span class="nav-icon">${icon}</span>${label}</button>`).join('')}<div class="side-note"><strong>AI ASSISTS. DOCTOR DECIDES.</strong>All generated content is a draft. Review and approve before use.</div></aside><main class="main">${content}</main></div></div>`;
  document.querySelector('#logout').onclick = signOut;
  document.querySelector('#menu-toggle').onclick = () => document.querySelector('#sidebar').classList.toggle('open');
  document.querySelectorAll('[data-page]').forEach(el => el.onclick = () => navigate(el.dataset.page));
}
async function navigate(page) { currentPage=page; if(page==='dashboard') return dashboard(); if(page==='patients') return patientsPage(); if(page==='notes') return notesPage(); if(page==='new-note') return newNotePage(); }
function pageHead(title, description, action='') { return `<div class="page-head"><div><h1>${title}</h1><p>${description}</p></div>${action}</div>`; }
async function dashboard() {
  currentPage='dashboard'; shell('<div class="empty">Loading your workspace…</div>');
  try {
    const [patients, notes] = await Promise.all([api('/patients'), api('/notes')]); patientsCache=patients;
      shell(`${localDemo?'<div class="notice">Browser demo mode: information is saved only in this browser. Authentication and storage are not secure for real patient data.</div>':''}${pageHead(`Good ${new Date().getHours()<12?'morning':'day'}, ${esc((user?.name||'Doctor').split(' ')[0])}`, 'Here is the latest from your workspace.', '<button class="btn btn-teal" data-page="new-note">＋ New consultation</button>')}<section class="cards"><article class="stat-card"><div class="stat-label">Total patients</div><div class="stat-number">${patients.length}</div><div class="stat-foot">In your private workspace</div></article><article class="stat-card"><div class="stat-label">Consultations</div><div class="stat-number">${notes.length}</div><div class="stat-foot">Across all patient records</div></article><article class="stat-card"><div class="stat-label">Awaiting review</div><div class="stat-number">${notes.filter(n=>n.status==='Draft').length}</div><div class="stat-foot">Drafts need your approval</div></article></section><section class="panel"><div class="panel-title"><h2>Recent clinical notes</h2><button class="link-button" data-page="notes">View all →</button></div>${notesTable(notes.slice(0,5))}</section><section class="panel"><div class="panel-title"><h2>Recently added patients</h2><button class="link-button" data-page="patients">View all →</button></div>${patientTable(patients.slice(0,5))}</section>`);
    bindNavigation();
  } catch(e) { shell(`${pageHead('Workspace','Your workspace could not be loaded.')}<div class="notice">${esc(e.message)}</div><button class="btn" onclick="dashboard()">Try again</button>`); }
}
function bindNavigation() { document.querySelectorAll('[data-page]').forEach(el=>el.onclick=()=>navigate(el.dataset.page)); }
function date(value) { try { return new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',year:'numeric'}).format(new Date(value)); } catch { return '—'; } }
function notesTable(notes) { if(!notes.length) return '<div class="empty">No clinical notes yet. Start a consultation to create the first one.</div>'; return `<div class="table-wrap"><table><thead><tr><th>Patient</th><th>Consultation</th><th>Date</th><th>Status</th><th>Review</th></tr></thead><tbody>${notes.map(n=>`<tr><td><strong>${esc(n.patient)}</strong></td><td><button class="link-button" onclick="viewNote(${n.id})">View note</button></td><td>${date(n.created_at)}</td><td><span class="badge ${n.status==='Approved'?'approved':''}">${esc(n.status)}</span></td><td>${n.status==='Approved'?`<button class="btn btn-light btn-sm" onclick="printNote(${n.id})">Export PDF</button>`:`<button class="btn btn-teal btn-sm" onclick="approveNote(${n.id})">Approve</button> <button class="btn btn-danger btn-sm" onclick="removeNote(${n.id})">Delete</button>`}</td></tr>`).join('')}</tbody></table></div>`; }
async function removeNote(id){if(!confirm('Delete this draft note?'))return;try{await api(`/notes/${id}`,{method:'DELETE'});toast('Draft deleted');notesPage();}catch(e){toast(e.message);}}
async function approveNote(id){if(!confirm('Approve this reviewed clinical note?'))return;try{await api(`/notes/${id}/approve`,{method:'POST'});document.querySelector('#close-view')?.click();toast('Note approved');if(currentPage==='notes')notesPage();else dashboard();}catch(e){toast(e.message);}}
async function viewNote(id){try{const note=await api(`/notes/${id}`);const modal=document.createElement('div');modal.style='position:fixed;inset:0;background:#17324d66;z-index:15;display:grid;place-items:center;padding:16px';modal.innerHTML=`<section class="panel" style="width:min(650px,100%);max-height:85vh;overflow:auto;margin:0"><div class="panel-title"><div><h2>Clinical note</h2><span class="badge ${note.status==='Approved'?'approved':''}">${esc(note.status)}</span></div><button class="link-button" id="close-view">✕</button></div><p class="subtle">${esc(note.patient)} · ${date(note.created_at)}</p>${note.status==='Approved'?`<div style="white-space:pre-wrap;line-height:1.8">${esc(note.content)}</div>`:`<div class="field"><label for="note-edit-content">Review and edit structured note</label><textarea id="note-edit-content" style="min-height:220px;line-height:1.7">${esc(note.content)}</textarea></div>`}<div class="actions">${note.status==='Approved'?`<button class="btn btn-light" onclick="printNote(${note.id})">Export PDF</button>`:`<button class="btn btn-light" id="save-note-edit">Save edits</button><button class="btn btn-teal" onclick="approveNote(${note.id})">Approve after review</button>`}</div></section>`;document.body.append(modal);modal.querySelector('#close-view').onclick=()=>modal.remove();const edit=modal.querySelector('#save-note-edit');if(edit)edit.onclick=async()=>{edit.disabled=true;try{await api(`/notes/${note.id}`,{method:'PUT',body:JSON.stringify({patient_id:note.patient_id,raw_text:note.raw_text,content:modal.querySelector('#note-edit-content').value})});modal.remove();toast('Changes saved');notesPage();}catch(e){toast(e.message);edit.disabled=false;}};}catch(e){toast(e.message);}}
function patientTable(rows) { if(!rows.length) return '<div class="empty">No patients in your workspace yet.</div>'; return `<div class="table-wrap"><table><thead><tr><th>Patient</th><th>Patient ID</th><th>Age</th><th>Consultations</th><th>Actions</th></tr></thead><tbody>${rows.map(p=>`<tr><td><strong>${esc(p.name)}</strong></td><td>CN-${String(p.id).padStart(4,'0')}</td><td>${p.age??'—'}</td><td>${p.consultations??0}</td><td><button class="btn btn-light btn-sm" onclick="openTimeline(${p.id})">History</button> <button class="btn btn-light btn-sm" onclick="editPatient(${p.id})">Edit</button> <button class="btn btn-danger btn-sm" onclick="removePatient(${p.id})">Delete</button></td></tr>`).join('')}</tbody></table></div>`; }
function editPatient(id){const p=patientsCache.find(x=>x.id===id);if(p)patientForm(p);}
async function removePatient(id){if(!confirm('Delete this patient and their consultation records? This cannot be undone.'))return;try{await api(`/patients/${id}`,{method:'DELETE'});toast('Patient deleted');patientsPage();}catch(e){toast(e.message);}}
async function patientsPage(query='') {
  currentPage='patients'; shell(`${pageHead('Patients','Manage your patient list and consultation history.','<button class="btn btn-teal" id="add-patient">＋ Add patient</button>')}<section class="panel"><div class="toolbar"><input id="patient-search" class="search" placeholder="Search patient name…" value="${esc(query)}"></div><div id="patient-results" class="empty">Loading patients…</div></section>`);
  try { patientsCache=await api(`/patients?q=${encodeURIComponent(query)}`); document.querySelector('#patient-results').innerHTML=patientTable(patientsCache); } catch(e) { document.querySelector('#patient-results').innerHTML=`<div class="empty">${esc(e.message)}</div>`; }
  document.querySelector('#patient-search').oninput=e=>{ clearTimeout(window.searchTimer); window.searchTimer=setTimeout(()=>patientsPage(e.target.value),250); };
  document.querySelector('#add-patient').onclick=()=>patientForm(); bindNavigation();
}
function patientForm(patient=null) {
  const modal=document.createElement('div'); modal.style='position:fixed;inset:0;background:#17324d66;z-index:15;display:grid;place-items:center;padding:16px';
  modal.innerHTML=`<form class="panel" style="width:min(500px,100%);margin:0" id="patient-form"><div class="panel-title"><h2>${patient?'Edit patient':'Add patient'}</h2><button type="button" class="link-button" id="close-modal">✕</button></div><div class="form-grid"><div class="field full-span"><label>Full name</label><input name="name" required minlength="2" maxlength="120" value="${esc(patient?.name||'')}"></div><div class="field"><label>Age</label><input name="age" type="number" min="0" max="130" value="${patient?.age??''}" placeholder="Optional"></div><div class="field"><label>Gender</label><select name="gender">${['Not specified','Female','Male','Non-binary','Prefer not to say'].map(x=>`<option ${patient?.gender===x?'selected':''}>${x}</option>`).join('')}</select></div><div class="field full-span"><label>Contact number</label><input name="contact" maxlength="40" value="${esc(patient?.contact||'')}" placeholder="Optional"></div></div><div class="actions"><button type="button" class="btn btn-light" id="cancel-modal">Cancel</button><button class="btn btn-teal">Save patient</button></div></form>`;
  document.body.append(modal); const close=()=>modal.remove(); modal.querySelectorAll('#close-modal,#cancel-modal').forEach(b=>b.onclick=close);
  modal.querySelector('form').onsubmit=async e=>{e.preventDefault();const f=new FormData(e.currentTarget);try{const payload={name:f.get('name'),age:f.get('age')?Number(f.get('age')):null,gender:f.get('gender'),contact:f.get('contact')};await api(patient?`/patients/${patient.id}`:'/patients',{method:patient?'PUT':'POST',body:JSON.stringify(payload)});close();toast('Patient saved');patientsPage();}catch(err){toast(err.message);}};
}
async function openTimeline(id) {
  try { const notes=await api(`/patients/${id}/timeline`); const patient=patientsCache.find(p=>p.id===id); const modal=document.createElement('div'); modal.style='position:fixed;inset:0;background:#17324d66;z-index:15;display:grid;place-items:center;padding:16px'; modal.innerHTML=`<section class="panel" style="width:min(650px,100%);max-height:85vh;overflow:auto;margin:0"><div class="panel-title"><div><h2>${esc(patient?.name||'Patient history')}</h2><span class="subtle">Consultation timeline · newest first</span></div><button class="link-button" id="close-timeline">✕</button></div>${notes.length?notes.map(n=>`<article style="border-left:2px solid var(--teal);padding:4px 0 16px 15px;margin:10px 0"><div style="font-weight:700;color:var(--navy)">${date(n.created_at)} <span class="badge ${n.status==='Approved'?'approved':''}">${esc(n.status)}</span></div><p class="subtle" style="white-space:pre-wrap">${esc(n.content)}</p>${n.status==='Approved'?`<button class="btn btn-light btn-sm" onclick="printNote(${n.id})">Export PDF</button>`:''}</article>`).join(''):'<div class="empty">No consultation history yet.</div>'}</section>`; document.body.append(modal); modal.querySelector('#close-timeline').onclick=()=>modal.remove(); } catch(e){toast(e.message);}
}
async function notesPage(query='') {
  currentPage='notes'; shell(`${pageHead('Clinical notes','Review consultation records and export approved notes.','<button class="btn btn-teal" data-page="new-note">＋ New consultation</button>')}<section class="panel"><div class="toolbar"><input id="note-search" class="search" placeholder="Search patient or note content…" value="${esc(query)}"><select id="status-filter" class="search" style="max-width:180px"><option value="">All statuses</option><option>Draft</option><option>Approved</option></select></div><div id="notes-results" class="empty">Loading notes…</div></section>`);
  async function refresh(){try{const rows=await api(`/notes?q=${encodeURIComponent(document.querySelector('#note-search').value)}&status_filter=${encodeURIComponent(document.querySelector('#status-filter').value)}`);document.querySelector('#notes-results').innerHTML=notesTable(rows);}catch(e){document.querySelector('#notes-results').innerHTML=`<div class="empty">${esc(e.message)}</div>`;}}
  document.querySelector('#note-search').oninput=()=>{clearTimeout(window.notesTimer);window.notesTimer=setTimeout(refresh,250)};document.querySelector('#status-filter').onchange=refresh; await refresh(); bindNavigation();
}
async function newNotePage() {
  currentPage='new-note'; shell(`<div id="note-content" class="empty">Loading patient list…</div>`);
  try { patientsCache=await api('/patients'); if(!patientsCache.length){document.querySelector('#note-content').innerHTML=`${pageHead('New consultation','Add a patient before starting a note.')}<div class="panel empty">Your patient list is empty.<br><button class="btn btn-teal" id="create-first" style="margin-top:14px">＋ Add patient</button></div>`;document.querySelector('#create-first').onclick=()=>patientForm();return;}
    document.querySelector('#note-content').outerHTML=`<div id="note-page">${pageHead('New consultation','Capture the encounter and prepare a structured draft.')}<div class="notice"><strong>AI ASSISTS. DOCTOR DECIDES.</strong> Generated documentation is a draft and must be reviewed. No diagnoses or treatment recommendations are generated.</div><div class="panel"><div class="form-grid"><div class="field"><label>Patient</label><select id="note-patient">${patientsCache.map(p=>`<option value="${p.id}">${esc(p.name)} · CN-${String(p.id).padStart(4,'0')}</option>`).join('')}</select></div></div><div class="note-workspace"><div><div class="field"><label for="raw-notes">Rough consultation notes</label><textarea id="raw-notes" maxlength="12000" placeholder="Enter only the information documented by the clinician…">${esc(draftRaw)}</textarea></div><div class="actions"><button class="btn btn-light" id="clear-note">Clear</button><button class="btn btn-teal" id="generate-note">✧ Generate structured note</button></div></div><div><div class="panel-title"><h2>Structured draft</h2><span class="badge" id="draft-badge">Not generated</span></div><div id="structured-fields"><div class="empty">Your structured draft will appear here.</div></div><div class="actions"><button class="btn btn-light" id="reject-note" disabled>Discard</button><button class="btn" id="save-note" disabled>Save as draft</button></div></div></div></div></div>`;
    document.querySelector('#generate-note').onclick=async()=>{draftRaw=document.querySelector('#raw-notes').value.trim();if(!draftRaw){toast('Enter consultation notes first.');return;}const button=document.querySelector('#generate-note');button.disabled=true;button.textContent='Organizing…';try{const res=await api('/notes/generate',{method:'POST',body:JSON.stringify({raw_text:draftRaw})});draftSections=res.sections;document.querySelector('#draft-badge').textContent=res.mode==='ai'?'AI draft':'Demo mode';document.querySelector('#draft-badge').className='badge';document.querySelector('#structured-fields').innerHTML=`<div class="notice">${esc(res.message)}</div>${sections.map(label=>`<div class="section-row"><label>${esc(label)}</label><input data-section="${esc(label)}" value="${esc(draftSections[label]||'Not specified')}"></div>`).join('')}`;document.querySelector('#save-note').disabled=false;document.querySelector('#reject-note').disabled=false;}catch(e){toast(e.message);}finally{button.disabled=false;button.textContent='✧ Generate structured note';}};
    document.querySelector('#clear-note').onclick=()=>{document.querySelector('#raw-notes').value='';draftRaw='';draftSections=null;document.querySelector('#structured-fields').innerHTML='<div class="empty">Your structured draft will appear here.</div>';document.querySelector('#save-note').disabled=true;document.querySelector('#reject-note').disabled=true;document.querySelector('#draft-badge').textContent='Not generated';};
    document.querySelector('#reject-note').onclick=()=>{draftSections=null;document.querySelector('#structured-fields').innerHTML='<div class="empty">Draft discarded. Generate a new draft when ready.</div>';document.querySelector('#save-note').disabled=true;document.querySelector('#reject-note').disabled=true;};
    document.querySelector('#save-note').onclick=async()=>{const button=document.querySelector('#save-note');button.disabled=true;const content=sections.map(s=>`${s}: ${document.querySelector(`[data-section="${CSS.escape(s)}"]`).value}`).join('\n\n');try{await api('/notes',{method:'POST',body:JSON.stringify({patient_id:Number(document.querySelector('#note-patient').value),raw_text:draftRaw,content})});toast('Draft saved for review');navigate('notes');}catch(e){toast(e.message);button.disabled=false;}};
  } catch(e){document.querySelector('#note-content').innerHTML=`${pageHead('New consultation','')}<div class="notice">${esc(e.message)}</div>`;}
}
async function printNote(id){try{const note=await api(`/notes/${id}/pdf`);const win=window.open('','_blank');if(!win){toast('Allow pop-ups to export this record.');return;}win.document.write(`<html><head><title>CareNote clinical note</title><style>body{font:14px Arial,sans-serif;color:#213446;max-width:760px;margin:45px auto;padding:0 25px}h1{color:#17324d}small{color:#657887}.body{white-space:pre-wrap;line-height:1.8;border-top:1px solid #ddd;padding-top:18px}.brand{color:#14a999;font-weight:bold}@media print{button{display:none}}</style></head><body><div class="brand">CareNote AI</div><h1>Clinical consultation</h1><small>${esc(note.patient)} · ${date(note.created_at)} · ${esc(note.status)}</small><p class="body">${esc(note.content)}</p><button onclick="window.print()">Print / Save as PDF</button><p><small>AI ASSISTS. DOCTOR DECIDES. Approved clinical documentation.</small></p></body></html>`);win.document.close();}catch(e){toast(e.message);}}
async function renderApp(){try{user=await api('/auth/me');await dashboard();}catch{if(token)signOut();else renderAuth();}}
window.printNote=printNote;window.openTimeline=openTimeline;window.dashboard=dashboard;window.approveNote=approveNote;window.viewNote=viewNote;window.editPatient=editPatient;window.removePatient=removePatient;window.removeNote=removeNote;
if(token)renderApp();else renderAuth();
