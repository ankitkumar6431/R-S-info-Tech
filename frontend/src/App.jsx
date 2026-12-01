import React from 'react';

import { useEffect, useMemo, useState } from 'react';
import axios from 'axios';
import {
  FileSpreadsheet,
  LogOut,
  Upload,
  Download,
  Users,
  TrendingUp,
  TrendingDown,
  LockKeyhole,
  Trash2,
  History,
  Trophy,
  ArrowRight,
  Search
} from 'lucide-react';

const API = import.meta.env.VITE_API_URL || 'http://127.0.0.1:5000/api';

function readStoredUser() {
  try {
    const saved = localStorage.getItem('ppt_user');
    return saved ? JSON.parse(saved) : null;
  } catch {
    localStorage.removeItem('ppt_user');
    localStorage.removeItem('ppt_token');
    return null;
  }
}

const money = n =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0
  }).format(Number(n || 0));

function App() {
  const [token, setToken] = useState(
    localStorage.getItem('ppt_token') || ''
  );

  const [user, setUser] = useState(readStoredUser);

  const [mode, setMode] = useState('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  const [activeTool, setActiveTool] = useState('comparison');

  const [files, setFiles] = useState({});
  const [data, setData] = useState(null);
  const [history, setHistory] = useState([]);
  const [users, setUsers] = useState([]);
  const [fileInputKeys, setFileInputKeys] = useState({});
  const [comparisonSearch, setComparisonSearch] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const headers = useMemo(
    () => ({ Authorization: `Bearer ${token}` }),
    [token]
  );

  async function auth(e) {
    e.preventDefault();
    setError('');

    try {
      const r = await axios.post(
        `${API}/auth/${mode}`,
        mode === 'login'
          ? { email, password }
          : { name, email, password }
      );

      localStorage.setItem('ppt_token', r.data.token);
      localStorage.setItem('ppt_user', JSON.stringify(r.data.user));

      setToken(r.data.token);
      setUser(r.data.user);
    } catch (x) {
      setError(
        x.response?.data?.error || 'Unable to authenticate'
      );
    }
  }

  function logout() {
    localStorage.removeItem('ppt_token');
    localStorage.removeItem('ppt_user');

    setToken('');
    setUser(null);
    setData(null);
    setFiles({});
    setActiveTool('comparison');
  }

  async function loadHistory() {
    try {
      const r = await axios.get(`${API}/history`, { headers });
      setHistory(r.data);
    } catch {}
  }

  async function deleteHistory(id) {
    if (!window.confirm('Delete this history record?')) return;

    try {
      await axios.delete(`${API}/history/${id}`, { headers });

      setHistory(old =>
        old.filter(item => item.id !== id)
      );

      setNotice('History record deleted successfully.');
    } catch (x) {
      setError(
        x.response?.data?.error || 'Unable to delete history.'
      );
    }
  }

  async function clearHistory() {
    if (
      !window.confirm(
        'Are you sure you want to delete all accessible history?'
      )
    ) return;

    try {
      await axios.delete(`${API}/history`, { headers });
      setHistory([]);
      setNotice('History cleared successfully.');
    } catch (x) {
      setError(
        x.response?.data?.error || 'Unable to clear history.'
      );
    }
  }

  async function loadUsers() {
    if (user?.role === 'admin') {
      try {
        const r = await axios.get(`${API}/admin/users`, {
          headers
        });
        setUsers(r.data);
      } catch {}
    }
  }

  useEffect(() => {
    if (token) {
      loadHistory();
      loadUsers();
    }
  }, [token, user?.role]);

  async function uploadYear(year, file) {
    if (!file) return;

    setBusy(true);
    setError('');
    setNotice('');

    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('year', year);

      const r = await axios.post(`${API}/upload`, fd, {
        headers: {
          ...headers,
          'Content-Type': 'multipart/form-data'
        }
      });

      setFiles(old => ({
        ...old,
        [year]: r.data
      }));

      setData(null);

      setFileInputKeys(old => ({
        ...old,
        [year]: (old[year] || 0) + 1
      }));

      setNotice(
        `${year} file uploaded: ${r.data.row_count} item rows detected.`
      );

      loadHistory();
    } catch (x) {
      setError(
        x.response?.data?.error || 'Upload failed'
      );
    } finally {
      setBusy(false);
    }
  }

  async function removeFile(year) {
    if (!files[year]) return;

    if (
      !window.confirm(
        `Are you sure you want to remove the ${year} Excel file?`
      )
    ) return;

    setBusy(true);
    setError('');
    setNotice('');

    try {
      await axios.delete(`${API}/upload/${year}`, { headers });

      setFiles(old => {
        const updated = { ...old };
        delete updated[year];
        return updated;
      });

      setData(null);

      setFileInputKeys(old => ({
        ...old,
        [year]: (old[year] || 0) + 1
      }));

      setNotice(
        `${year} Excel file removed. Other year files are unchanged.`
      );

      loadHistory();
    } catch (x) {
      setError(
        x.response?.data?.error ||
        `Could not remove ${year} file.`
      );
    } finally {
      setBusy(false);
    }
  }

  async function compare() {
    setBusy(true);
    setError('');

    try {
      const r = await axios.post(
        `${API}/compare`,
        { files },
        { headers }
      );

      setData(r.data);
      setNotice('Comparison completed.');
      loadHistory();
    } catch (x) {
      setError(
        x.response?.data?.error || 'Comparison failed'
      );
    } finally {
      setBusy(false);
    }
  }

  async function downloadTop20() {
    try {
      const r = await axios.get(`${API}/top20-report`, {
        headers,
        responseType: 'blob'
      });
      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'top_20_vendors.xlsx';
      a.click();
      URL.revokeObjectURL(url);
      setNotice('Top 20 vendor Excel report downloaded successfully.');
      loadHistory();
    } catch (x) {
      setError(x.response?.data?.error || 'Run a comparison before downloading the Top 20 vendor report.');
    }
  }

  async function download() {
    try {
      const r = await axios.get(`${API}/report`, {
        headers,
        responseType: 'blob'
      });

      const url = URL.createObjectURL(r.data);
      const a = document.createElement('a');

      a.href = url;
      a.download = 'purchase_price_comparison.xlsx';
      a.click();

      URL.revokeObjectURL(url);
      loadHistory();
    } catch {
      setError(
        'Please run a comparison before downloading.'
      );
    }
  }

  // LOGIN / REGISTER SCREEN

  if (!token || !user) {
    return (
      <main className="auth-wrap">

        <section className="auth-showcase">

          <div className="showcase-brand">
            <div className="brand-mark">
              <FileSpreadsheet />
            </div>

            <span>
              Analytics<span className="brand-accent">Tool</span>
            </span>
          </div>

          <div className="showcase-copy">

            <span className="showcase-kicker">
              PROCUREMENT & FINANCIAL ANALYTICS
            </span>

            <h2>
              Smarter Procurement.
              <br />
              <em>Better Decisions.</em>
            </h2>

            <p>
              Upload purchase data, compare vendor prices across years
              and make smarter procurement decisions — all in one
              unified platform.
            </p>

            <div className="showcase-points">
              <span>
                <TrendingUp />
                Price Comparison
              </span>


              <span>
                <LockKeyhole />
                Secure Data Management
              </span>
            </div>

          </div>

          <div className="showcase-foot">
            SMART PROCUREMENT
            <span> • </span>
            ACCURATE COMPARISON
            <span> • </span>
            BETTER CONTROL
          </div>

        </section>

        <form className="auth-card" onSubmit={auth}>

          <div className="mobile-brand">
            <div className="brand-mark">
              <FileSpreadsheet />
            </div>

            <b>
              ANALYTICS <span className="brand-accent">TOOL</span>
            </b>
          </div>

          <p className="eyebrow">
            {mode === 'login'
              ? 'YOUR WORKSPACE AWAITS'
              : 'GET STARTED'}
          </p>

          <h1>
            {mode === 'login'
              ? 'Welcome back'
              : 'Create your account'}
          </h1>

          <p className="auth-subtitle">
            {mode === 'login'
              ? 'Sign in to access your purchase price comparison workspace.'
              : 'Create an account to manage and compare purchase data.'}
          </p>

          {mode === 'register' && (
            <label>
              Full name
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="Enter your full name"
                required
              />
            </label>
          )}

          <label>
            Email address
            <input
              type="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
              placeholder="you@company.com"
              required
            />
          </label>

          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              placeholder="Enter your password"
              minLength="8"
              required
            />
          </label>

          {error && <div className="error">{error}</div>}

          <button className="primary full">
            {mode === 'login'
              ? 'Sign in to dashboard'
              : 'Create account'}
            <span> → </span>
          </button>

          <button
            type="button"
            className="link full"
            onClick={() => {
              setMode(
                mode === 'login' ? 'register' : 'login'
              );
              setError('');
            }}
          >
            {mode === 'login'
              ? 'New to PricePulse? Create an account'
              : 'Already have an account? Sign in'}
          </button>

          <p className="tiny">
            <LockKeyhole size={13} />
            Your data is protected with secure authentication
          </p>

        </form>
      </main>
    );
  }

  // MAIN APPLICATION

  return (
    <div className="app-shell">

      {/* SIDEBAR */}

      <aside className="sidebar">

        <div className="brand">
          <div className="brand-mark small">
            <FileSpreadsheet />
          </div>

          <div>
            <b>Analytics Platform</b>
            
          </div>
        </div>

        <div className="nav-label">WORKSPACE</div>

        <button
          type="button"
          className={`nav ${activeTool === 'comparison' ? 'active' : ''}`}
          onClick={() => {
            setActiveTool('comparison');
            setError('');
            setNotice('');
          }}
        >
          <FileSpreadsheet />
          <span>Price Comparison Tool</span>
        </button>



        {user.role === 'admin' && (
          <>
            <div className="nav-label">ADMIN</div>

            <a className="nav">
              <Users />
              <span>User Management</span>
            </a>
          </>
        )}

        <div className="side-bottom">

          <div className="avatar">
            {user.name?.[0]?.toUpperCase()}
          </div>

          <div className="user-meta">
            <b>{user.name}</b>
            <small>{user.role}</small>
          </div>

          <button
            className="icon-btn"
            onClick={logout}
            title="Logout"
          >
            <LogOut />
          </button>

        </div>
      </aside>

      {/* MAIN CONTENT */}

      <main className="main">

        <header className="topbar">

          <div>
            <p className="eyebrow">COMPARISON WORKSPACE</p>

            <h2>
              Price Comparison Tool
            </h2>
          </div>

          <div className="top-user">
            {user.email}
            <span className="role-pill">{user.role}</span>
          </div>

        </header>

        {error && <div className="error banner">{error}</div>}
        {notice && <div className="success banner">{notice}</div>}

        {/* PRICE COMPARISON TOOL */}

        {activeTool === 'comparison' && (
          <>

            <section className="stats">

              <Stat
                label="Items Compared"
                value={data?.summary.items ?? '—'}
                icon={<FileSpreadsheet />}
              />

              <Stat
                label="Vendors"
                value={data?.summary.vendors ?? '—'}
                icon={<Users />}
              />

              <Stat
                label="Total Savings"
                value={data ? money(data.summary.saving) : '—'}
                positive
                icon={<TrendingUp />}
              />

              <Stat
                label="Extra Cost / Loss"
                value={data ? money(data.summary.loss) : '—'}
                negative
                icon={<TrendingDown />}
              />

            </section>

            <section className="panel">

              <div className="panel-head">

                <div>
                  <h3>Upload Purchase Price Data</h3>

                  <p className="muted">
                    Upload Excel files for 2026, 2027 and 2028
                    to compare purchase prices.
                  </p>
                </div>

                <span className="status">XLSX / XLS</span>

              </div>

              <div className="upload-grid">

                {[2026, 2027, 2028].map(y => (
                  <div className="upload-tile" key={y}>

                    <div className="year">{y}</div>

                    <label className="upload-select">
                      <Upload />

                      <b>
                        {files[y]?.filename || 'Choose Excel file'}
                      </b>

                      <input
                        key={fileInputKeys[y] || 0}
                        type="file"
                        accept=".xlsx,.xls"
                        onChange={e =>
                          uploadYear(String(y), e.target.files[0])
                        }
                      />
                    </label>

                    <small>
                      {files[y]
                        ? `${files[y].row_count} rows detected`
                        : 'Click to browse'}
                    </small>

                    {files[y] && (
                      <button
                        type="button"
                        className="remove-file"
                        onClick={() => removeFile(String(y))}
                        disabled={busy}
                      >
                        <Trash2 size={14} />
                        Remove
                      </button>
                    )}

                  </div>
                ))}

              </div>

              <div className="actions">

                <button
                  className="primary"
                  onClick={compare}
                  disabled={
                    busy || Object.keys(files).length < 2
                  }
                >
                  {busy
                    ? 'Processing…'
                    : 'Compare Uploaded Years'}
                </button>

                <button
                  className="secondary"
                  onClick={download}
                  disabled={!data}
                >
                  <Download />
                  Download Excel Report
                </button>

              </div>

            </section>

            {data && (
              <>

                <section className="panel">

                  <div className="panel-head">

                    <div>
                      <h3>Year-wise Comparison</h3>

                      <p className="muted">
                        Positive values are savings; negative
                        values are additional purchase cost.
                      </p>
                    </div>

                    <span className="status">
                      Matched items: {data.results.length}
                    </span>

                  </div>

                 <div className="search-row">
                    <Search size={17} />
                    <input value={comparisonSearch} onChange={e => setComparisonSearch(e.target.value)} placeholder="Search Vendor No., Vendor Name, Item No. or Product..." />
                    {comparisonSearch && <button type="button" className="clear-search" onClick={() => setComparisonSearch('')}>Clear</button>}
                 </div>
                 <div className="table-wrap" style={{ overflowX: 'auto' }}>

                    <table style={{ minWidth: '1000px', width: '100%' }}>
                      <thead>
                        <tr>
                         <th>Vendor No.</th>
                         <th>Vendor</th>
                         <th>Item No.</th>
                         <th>Product</th>

                          {data.summary.compared_years.map(y => (
                            <th key={y}>{y} Purchase</th>
                          ))}

                          <th>Changes</th>
                        </tr>
                      </thead>

                      <tbody>
                        {data.results.filter(r => [r.vendor_number, r.vendor_id, r.vendor_name, r.item_number, r.product_name].some(v => String(v || '').toLowerCase().includes(comparisonSearch.toLowerCase()))).slice(0, 100).map((r, i) => (
                          <tr key={`${r.vendor_number}-${r.item_number}-${i}`}>
                           <td>{r.vendor_number || r.vendor_id}</td>
<td>{r.vendor_name}</td>
<td>{r.item_number}</td>
<td>{r.product_name}</td>

                            {data.summary.compared_years.map(y => (
                              <td key={y}>
                                {money(r.values[y])}
                              </td>
                            ))}

                            <td>
                              {Object.entries(r.changes).map(([k, v]) => (
                                <span
                                  className={
                                    v >= 0 ? 'positive' : 'negative'
                                  }
                                  key={k}
                                >
                                  {v >= 0 ? '+' : '−'}
                                  {money(Math.abs(v))}
                                </span>
                              ))}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                  </div>
                </section>

                <section className="panel">

                  <div className="panel-head">
                    <div>
                      <h3>
                        <Trophy /> Top 20 Vendors
                      </h3>

                      <p className="muted">
                        Ranked by net saving across uploaded years.
                      </p>
                    </div>
                    <button
                      type="button"
                      className="secondary"
                      onClick={downloadTop20}
                      disabled={!data?.top20?.length}
                    >
                      <Download /> Download Top 20 Excel
                    </button>
                  </div>

                  <div className="table-wrap">

                    <table>
                      <thead>
                        <tr>
                          <th>#</th>
                          <th>Vendor</th>
                          <th>Saving</th>
                          <th>Extra cost</th>
                        </tr>
                      </thead>

                      <tbody>
                        {data.top20.map((v, i) => (
                          <tr key={v.vendor_id}>
                            <td>{i + 1}</td>
                            <td>{v.vendor_name}</td>
                            <td className="positive">
                              +{money(v.saving)}
                            </td>
                            <td className="negative">
                              −{money(v.loss)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                  </div>
                </section>

              </>
            )}

            <section className="panel">

              <div className="panel-head">

                <div>
                  <h3>
                    <History /> Activity History
                  </h3>

                  <p className="muted">
                    {user.role === 'admin'
                      ? 'Recent activity from all users'
                      : 'Your recent activity'}
                  </p>
                </div>

                <button
                  className="secondary"
                  onClick={clearHistory}
                  disabled={history.length === 0}
                >
                  <Trash2 size={16} />
                  Clear All History
                </button>

              </div>

              <div className="table-wrap">

                <table>
                  <thead>
                    <tr>
                      {user.role === 'admin' && <th>User</th>}
                      <th>Action</th>
                      <th>Details</th>
                      <th>Date & time</th>
                      <th>Delete</th>
                    </tr>
                  </thead>

                  <tbody>

                    {history.length === 0 ? (
                      <tr>
                        <td colSpan={user.role === 'admin' ? 5 : 4}>
                          No history available.
                        </td>
                      </tr>
                    ) : (
                      history.slice(0, 30).map(h => (
                        <tr key={h.id}>

                          {user.role === 'admin' && (
                            <td>{h.user_email}</td>
                          )}

                          <td>{h.action}</td>
                          <td>{h.details}</td>

                          <td>
                            {new Date(h.created_at).toLocaleString()}
                          </td>

                          <td>
                            <button
                              className="icon-btn"
                              title="Delete history"
                              onClick={() => deleteHistory(h.id)}
                            >
                              <Trash2 size={16} />
                            </button>
                          </td>

                        </tr>
                      ))
                    )}

                  </tbody>
                </table>

              </div>
            </section>

          </>
        )}

        {/* ADMIN USER MANAGEMENT */}

        {user.role === 'admin' && (
          <section className="panel">

            <div className="panel-head">

              <div>
                <h3>
                  <Users /> Registered Users
                </h3>

                <p className="muted">
                  Admin account can view all users.
                </p>
              </div>

            </div>

            <div className="table-wrap">

              <table>
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Role</th>
                  </tr>
                </thead>

                <tbody>
                  {users.map(u => (
                    <tr key={u.id}>
                      <td>{u.name}</td>
                      <td>{u.email}</td>
                      <td>{u.role}</td>
                    </tr>
                  ))}
                </tbody>
              </table>

            </div>
          </section>
        )}

      </main>
    </div>
  );
}

function Stat({ label, value, icon, positive, negative }) {
  return (
    <div className="stat">

      <div className="stat-top">
        <span>{label}</span>
        <span className="stat-icon">{icon}</span>
      </div>

      <strong
        className={
          positive ? 'positive' :
          negative ? 'negative' : ''
        }
      >
        {value}
      </strong>

    </div>
  );
}

export default App;
