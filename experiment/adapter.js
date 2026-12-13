/* ============================================================
   TrajPG 主观实验 · 正式后端适配层（Supabase 直连）
   替换 public/adapter.js 即可；页面其他代码不用动。
   需要 runtime-config.js 提供 supabaseUrl 与 supabaseAnonKey。
   ============================================================ */
window.MotionStudyPreview = { newId: () => crypto.randomUUID(), store: localStorage, persistent: true };

window.MotionStudyAdapter = () => {
  const cfg = window.MotionStudyRuntime || {};
  const base = String(cfg.supabaseUrl || '').replace(/\/$/, '');
  const anon = cfg.supabaseAnonKey || '';

  async function rpc(fn, params, token) {
    if (!base || !anon) throw Error('前端配置缺少 supabaseUrl / supabaseAnonKey，请检查 runtime-config.js');
    const result = await fetch(base + '/rest/v1/rpc/' + fn, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': anon,
        'Authorization': 'Bearer ' + (token || anon)
      },
      body: JSON.stringify(params)
    });
    const data = await result.json().catch(() => ({}));
    if (!result.ok) {
      throw Error(data.message || data.error_description || data.error || ('请求失败（' + result.status + '）'));
    }
    return data;
  }

  return {
    mode: 'live',
    open: (code, entry, requested, token) => rpc('external_subjective_open', {
      p_code: code,
      p_entry: entry,
      p_requested: requested,
      p_consent: entry === 'new',
      p_token: token || null
    }),
    mutate: (profile, action, payload) => rpc('external_subjective_mutate', {
      p_code: profile.code,
      p_sid: profile.session_id,
      p_action: action,
      p_payload: payload,
      p_token: profile.token
    })
  };
};
