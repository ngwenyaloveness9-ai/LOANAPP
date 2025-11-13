/* script.js
   Frontend ready for backend integration (MySQL via API).
   - Expected backend endpoints (you can adapt paths):
     POST /api/register           (body: JSON {name,address,phone,email,password})
     POST /api/login              (body: JSON {email,password}) -> returns user object + token
     POST /api/upload             (multipart/form-data: files) -> returns { id: fileId, url }
     POST /api/loans              (multipart/form-data or JSON + file references)
     POST /api/repayments         (JSON)
   This script will:
   - Try to call backend endpoints (fetch).
   - If fetch fails (no backend), falls back to localStorage demo mode.
*/

/* ---------- Configuration ---------- */
const API_BASE = '/api'; // change to your real API base
const FILE_MAX_BYTES = 5 * 1024 * 1024; // 5MB max per file (adjust as needed)
const LS_USERS = 'lt_users_v1';
const LS_ACTIVE = 'lt_active_user_v1';
const LS_LOANS = 'lt_loans_v1';
const INTEREST_RATE = 0.12;

/* ---------- Helpers ---------- */
const $ = id => document.getElementById(id);
const money = n => 'R' + Number(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const load = k => JSON.parse(localStorage.getItem(k) || '[]');
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

// simple backend POST helper: returns response JSON or throws
async function apiPost(path, body, isForm = false, token = null) {
  const url = API_BASE + path;
  const headers = {};
  if (!isForm) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = 'Bearer ' + token;

  const opts = {
    method: 'POST',
    headers,
    body: isForm ? body : JSON.stringify(body)
  };

  const res = await fetch(url, opts);
  if (!res.ok) throw new Error('API error ' + res.status);
  return res.json();
}

// Upload single file via FormData -> returns server response
async function uploadFileToBackend(file, fieldName = 'file', token = null) {
  const fd = new FormData();
  fd.append(fieldName, file);
  // adjust path on backend to /api/upload or similar
  return apiPost('/upload', fd, true, token);
}

/* ---------- UI wiring ---------- */
function hideAll() {
  ['apply-view', 'repay-view', 'apply-result', 'repay-result', 'welcome'].forEach(id => $(id)?.classList.add('d-none'));
}
$('show-login').onclick = () => { $('register-view').classList.add('d-none'); $('login-view').classList.remove('d-none'); $('user-status').textContent = 'Sign in'; };
$('show-register').onclick = () => { $('login-view').classList.add('d-none'); $('register-view').classList.remove('d-none'); $('user-status').textContent = 'Create account'; };
$('btn-logout').onclick = () => { localStorage.removeItem(LS_ACTIVE); location.reload(); };

/* ---------- Auth (register/login) ---------- */
$('register-form').onsubmit = async e => {
  e.preventDefault();
  const payload = {
    name: $('reg-name').value.trim(),
    address: $('reg-address').value.trim(),
    phone: $('reg-phone').value.trim(),
    email: $('reg-email').value.trim().toLowerCase(),
    password: $('reg-pass').value
  };

  // Try backend first
  try {
    const res = await apiPost('/register', payload);
    // expect res.user and maybe token
    const user = res.user || res;
    localStorage.setItem(LS_ACTIVE, JSON.stringify(user));
    showUser(user);
    return;
  } catch (err) {
    // fallback: localStorage demo
    const users = load(LS_USERS);
    if (users.find(u => u.email === payload.email)) return alert('Email already exists (demo)');
    const user = { id: Date.now(), ...payload };
    users.push(user); save(LS_USERS, users);
    localStorage.setItem(LS_ACTIVE, JSON.stringify(user));
    showUser(user);
  }
};

$('login-form').onsubmit = async e => {
  e.preventDefault();
  const email = $('login-email').value.trim().toLowerCase();
  const password = $('login-pass').value;

  try {
    const res = await apiPost('/login', { email, password });
    // expect res.user and token
    const user = res.user || res;
    if (res.token) user.token = res.token;
    localStorage.setItem(LS_ACTIVE, JSON.stringify(user));
    showUser(user);
    return;
  } catch (err) {
    // fallback
    const u = load(LS_USERS).find(x => x.email === email && x.password === password || x.pass === password || x.pass === undefined && x.password === undefined && true);
    if (!u) {
      // Plain demo check: attempt match on stored 'pass' too
      const u2 = load(LS_USERS).find(x => x.email === email && x.pass === password);
      if (!u2) return alert('Wrong login (or backend unreachable). For demo, re-register.');
      localStorage.setItem(LS_ACTIVE, JSON.stringify(u2));
      showUser(u2);
      return;
    }
    localStorage.setItem(LS_ACTIVE, JSON.stringify(u));
    showUser(u);
  }
};

/* ---------- On load ---------- */
window.onload = () => {
  const a = JSON.parse(localStorage.getItem(LS_ACTIVE) || 'null');
  if (a) showUser(a);
  else {
    $('main-branch-details').classList.remove('d-none');
    $('sidebar-branch-details').classList.add('d-none');
    $('btn-apply').classList.add('d-none');
    $('btn-repay').classList.add('d-none');
    $('user-status').textContent = 'Guest';
  }
};

function showUser(u) {
  $('nav-user').textContent = u.name || u.email;
  $('btn-logout').classList.remove('d-none');
  $('register-view').classList.add('d-none');
  $('login-view').classList.add('d-none');
  $('welcome-name').textContent = 'Welcome, ' + (u.name || u.email);
  $('btn-apply').classList.remove('d-none');
  $('btn-repay').classList.remove('d-none');
  $('main-branch-details').classList.add('d-none');
  $('sidebar-branch-details').classList.remove('d-none');
  refreshLoansUI();
}

/* ---------- Apply (with PDF upload) ---------- */
$('btn-apply').onclick = () => { hideAll(); $('apply-view').classList.remove('d-none'); };
$('cancel-apply').onclick = () => { hideAll(); $('welcome').classList.remove('d-none'); };

$('apply-form').onsubmit = async e => {
  e.preventDefault();
  const active = JSON.parse(localStorage.getItem(LS_ACTIVE) || 'null');
  if (!active) return alert('Please login first');

  const branch = $('apply-branch').value;
  const amt = parseFloat($('loan-amount').value);
  const rep = $('repayment-date').value;
  if (!$('agree-terms').checked) return alert('Agree to terms');
  if (isNaN(amt) || amt <= 0) return alert('Enter valid amount');

  // Files
  const idFile = $('id-pdf').files[0];
  const incomeFile = $('income-pdf').files[0];
  if (!idFile) return alert('Please upload an ID PDF');
  if (!incomeFile) return alert('Please upload income PDF (payslip or 3-month bank statement)');

  // Validate file types & size
  if (idFile.type !== 'application/pdf') return alert('ID must be a PDF');
  if (incomeFile.type !== 'application/pdf') return alert('Income document must be a PDF');
  if (idFile.size > FILE_MAX_BYTES || incomeFile.size > FILE_MAX_BYTES) return alert('One or more files exceed max size (5MB).');

  const term = amt <= 5000 ? 3 : 6;
  const interest = amt * INTEREST_RATE * (term / 12);
  const total = +(amt + interest).toFixed(2);
  const loanData = {
    id: 'L' + Date.now(),
    userId: active.id,
    branch,
    amount: +amt.toFixed(2),
    interest: +interest.toFixed(2),
    total,
    balance: total,
    repaymentDate: rep,
    termMonths: term,
    status: 'PENDING', // backend can change to APPROVED after checks
    createdAt: new Date().toISOString()
  };

  // Try upload + create loan via backend
  try {
    // upload files first
    const token = active.token || null;
    const idRes = await uploadFileToBackend(idFile, 'idPdf', token);
    const incomeRes = await uploadFileToBackend(incomeFile, 'incomePdf', token);

    // backend expects loan creation with file references
    const payload = new FormData();
    payload.append('loan', JSON.stringify(loanData));
    payload.append('idFileRef', JSON.stringify(idRes));     // adjust to your API shape
    payload.append('incomeFileRef', JSON.stringify(incomeRes));

    // If your backend expects JSON only with uploaded file IDs, change to JSON and send file IDs
    const loanRes = await apiPost('/loans', payload, true, token);

    $('apply-result').classList.remove('d-none');
    $('apply-result').innerHTML = `<div class="alert alert-success">Application submitted. Server ID: ${loanRes.id || loanData.id}</div>`;
    refreshLoansUI();
    hideAll(); $('welcome').classList.remove('d-none');
    return;
  } catch (err) {
    // Fallback: localStorage demo mode (store base64 of files)
    try {
      const idBase64 = await fileToBase64(idFile);
      const incBase64 = await fileToBase64(incomeFile);
      const loans = load(LS_LOANS);
      loanData.files = { idPdfName: idFile.name, idPdfBase64: idBase64, incomePdfName: incomeFile.name, incomePdfBase64: incBase64 };
      loans.push(loanData);
      save(LS_LOANS, loans);

      $('apply-result').classList.remove('d-none');
      $('apply-result').innerHTML = `<div class="alert alert-success">(Demo) Loan recorded locally for ${money(loanData.total)}. ID: ${loanData.id}</div>`;
      refreshLoansUI();
      hideAll(); $('welcome').classList.remove('d-none');
      return;
    } catch (e2) {
      alert('Failed to submit application: ' + (e2.message || e2));
    }
  }
};

/* ---------- Repayment (PayShap) ---------- */
$('btn-repay').onclick = () => { hideAll(); $('repay-view').classList.remove('d-none'); };
$('cancel-pay').onclick = () => { hideAll(); $('welcome').classList.remove('d-none'); };

$('repay-form').onsubmit = async e => {
  e.preventDefault();
  const active = JSON.parse(localStorage.getItem(LS_ACTIVE) || 'null');
  if (!active) return alert('Please login');

  const alias = $('payshap-alias').value.trim();
  const bank = $('payshap-bank').value.trim();
  const pay = parseFloat($('pay-amount').value);
  if (!alias || !bank) return alert('Enter PayShap alias and bank');
  if (isNaN(pay) || pay <= 0) return alert('Invalid amount');

  // Determine oldest loan with balance
  const allLoans = load(LS_LOANS);
  const userLoans = allLoans.filter(l => l.userId === active.id && l.balance > 0);
  if (!userLoans.length) return alert('No active loans to repay (demo)');

  userLoans.sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const loan = userLoans[0];

  // Try to send to backend repayment endpoint
  try {
    const token = active.token || null;
    const payload = { loanId: loan.id, amount: pay, payshap: { alias, bank }, branch: $('repay-branch').value };
    const res = await apiPost('/repayments', payload, false, token);
    $('repay-result').classList.remove('d-none');
    $('repay-result').innerHTML = `<div class="alert alert-success">Payment accepted by server. Ref: ${res.ref || 'N/A'}</div>`;
    refreshLoansUI();
    hideAll(); $('welcome').classList.remove('d-none');
    return;
  } catch (err) {
    // fallback: local apply payment
    const idx = allLoans.findIndex(l => l.id === loan.id);
    if (idx === -1) return alert('Loan not found');
    const applied = Math.min(pay, allLoans[idx].balance);
    allLoans[idx].balance = +(allLoans[idx].balance - applied).toFixed(2);
    if (!allLoans[idx].payments) allLoans[idx].payments = [];
    allLoans[idx].payments.push({ date: new Date().toISOString(), amount: applied, payshap: { alias, bank } });
    save(LS_LOANS, allLoans);
    $('repay-result').classList.remove('d-none');
    $('repay-result').innerHTML = `<div class="alert alert-success">(Demo) Paid ${money(applied)}. Remaining ${money(allLoans[idx].balance)}.</div>`;
    refreshLoansUI();
    hideAll(); $('welcome').classList.remove('d-none');
    return;
  }
};

/* ---------- Utilities ---------- */
function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = e => reject(e);
    r.readAsDataURL(file);
  });
}

/* ---------- Dashboard & loans listing ---------- */
function refreshLoansUI() {
  const a = JSON.parse(localStorage.getItem(LS_ACTIVE) || 'null');
  if (!a) return;
  const loans = load(LS_LOANS).filter(l => l.userId === a.id);
  const active = loans.filter(l => l.balance > 0);
  $('loans-count').textContent = active.length;
  const activeList = $('active-loans-list'); activeList.innerHTML = '';
  if (active.length) {
    active.forEach(l => {
      const div = document.createElement('div');
      div.className = 'loan-item';
      div.innerHTML = `<strong>${l.id}</strong> (${l.branch})<br>
        Balance: <span class="text-danger">${money(l.balance)}</span><br>
        Repay by: ${l.repaymentDate}`;
      activeList.appendChild(div);
    });
  } else {
    activeList.innerHTML = '<div class="small-muted">No active loans.</div>';
  }

  const c = $('loans-container'); c.innerHTML = '';
  if (!loans.length) { c.innerHTML = '<div class="small-muted">No loans yet.</div>'; $('loans-list').classList.add('d-none'); return; }
  $('loans-list').classList.remove('d-none');

  loans.forEach(l => {
    const col = l.balance > 0 ? 'text-danger' : 'text-success';
    const pList = l.payments ? l.payments.map(p => `<li>${new Date(p.date).toLocaleString()} - ${money(p.amount)}</li>`).join('') : '';
    const details = `
    <ul class="small-muted">
      <li>Amount: ${money(l.amount)}</li>
      <li>Interest: ${money(l.interest)}</li>
      <li>Total repay: ${money(l.total)}</li>
      <li>Balance: <strong>${money(l.balance)}</strong></li>
      <li>Repayment date: ${l.repaymentDate}</li>
      <li>Term: ${l.termMonths} months</li>
      <li>Status: ${l.status}</li>
      ${pList ? `<li><strong>Payments:</strong><ul>${pList}</ul></li>` : ''}
    </ul>`;
    const card = document.createElement('div');
    card.className = 'card p-3 mb-2';
    card.innerHTML = `
      <div class="d-flex justify-content-between">
        <div><strong>${l.id}</strong> — ${l.branch}</div>
        <div class="${col} fw-bold">${money(l.balance)}</div>
      </div>
      <details class="mt-2"><summary>View Details</summary>${details}</details>`;
    c.appendChild(card);
  });
}
