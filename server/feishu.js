/**
 * 飞书（Lark）通讯录接入。
 *
 * 走开放平台「自建应用」的 tenant_access_token，读取部门与成员，映射成本系统的员工档案。
 * 需要的应用权限（在飞书开放平台 → 权限管理中开通）：
 *   - contact:department.base:readonly   读取部门基础信息
 *   - contact:user.base:readonly         读取成员基础信息
 *   - contact:user.employee_id:readonly  读取成员工号（可选，用于和内部工号对齐）
 * 开通后需要管理员在「应用发布」里审核通过，token 才会带上对应权限。
 *
 * 注意：绩效/KPI 属于绩效系统，飞书通讯录接口拿不到；
 * KPI 仍通过 Excel 导入，或由后续对接绩效系统补齐。
 */
import { bad } from './util.js';

const TIMEOUT = 15000;

function cfgOf(settings) {
  const f = settings?.feishu || {};
  return {
    appId: String(f.appId || '').trim(),
    appSecret: String(f.appSecret || '').trim(),
    baseURL: String(f.baseURL || 'https://open.feishu.cn').replace(/\/+$/, ''),
  };
}

export function feishuConfigured(settings) {
  const c = cfgOf(settings);
  return Boolean(c.appId && c.appSecret);
}

async function callFeishu(cfg, path, { method = 'GET', token, body, query } = {}) {
  const url = new URL(`${cfg.baseURL}${path}`);
  if (query) for (const [k, v] of Object.entries(query)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  try {
    const resp = await fetch(url, {
      method,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await resp.text();
    let data;
    try { data = JSON.parse(text); } catch { throw bad(`飞书接口返回非 JSON（HTTP ${resp.status}）: ${text.slice(0, 200)}`); }
    if (data.code !== 0) {
      throw bad(explainFeishuError(data), { code: data.code, msg: data.msg, path });
    }
    return data.data ?? data;
  } catch (err) {
    if (err.name === 'AbortError') throw bad(`飞书接口超时（${TIMEOUT}ms）`);
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** 把飞书的错误码翻译成可操作的中文提示 */
function explainFeishuError(data) {
  const map = {
    10003: 'app_id 或 app_secret 不正确',
    10014: 'app_secret 不正确',
    99991663: 'tenant_access_token 无效或已过期',
    99991672: '应用缺少所需权限，请在开放平台开通通讯录读取权限',
    40001: '参数错误',
    40003: '无权限访问该资源',
    41050: '应用未发布或未通过管理员审核',
  };
  const base = map[data.code] || data.msg || `错误码 ${data.code}`;
  return `飞书返回错误：${base}（code=${data.code}${data.msg ? `, msg=${data.msg}` : ''}）`;
}

export async function getTenantToken(settings) {
  const cfg = cfgOf(settings);
  if (!cfg.appId || !cfg.appSecret) throw bad('尚未配置飞书 App ID / App Secret');
  const data = await callFeishu(cfg, '/open-apis/auth/v3/tenant_access_token/internal', {
    method: 'POST',
    body: { app_id: cfg.appId, app_secret: cfg.appSecret },
  });
  return { token: data.tenant_access_token, expire: data.expire, cfg };
}

/** 拉取部门树（最多 3 层，够用且避免请求爆炸） */
export async function listDepartments(settings) {
  const { token, cfg } = await getTenantToken(settings);
  const byId = new Map();
  const queue = [{ id: '0', depth: 0 }];

  while (queue.length) {
    const cur = queue.shift();
    if (cur.depth > 3) continue;
    let pageToken = '';
    do {
      const data = await callFeishu(cfg, '/open-apis/contact/v3/departments', {
        token,
        query: {
          parent_department_id: cur.id,
          page_size: 50,
          page_token: pageToken,
          department_id_type: 'open_department_id',
          user_id_type: 'open_id',
        },
      });
      for (const d of data.items || []) {
        byId.set(d.open_department_id, d);
        if (d.open_department_id) queue.push({ id: d.open_department_id, depth: cur.depth + 1 });
      }
      pageToken = data.has_more ? data.page_token : '';
    } while (pageToken);
  }

  return [...byId.values()].map((d) => ({
    id: d.open_department_id,
    name: d.name,
    parentId: d.parent_department_id,
    leaderUserId: d.leader_user_id,
    memberCount: d.member_count,
  }));
}

/** 拉取成员（分页），返回原始飞书字段 + 映射后的员工档案 */
export async function listUsers(settings) {
  const { token, cfg } = await getTenantToken(settings);
  const departments = await listDepartments(settings).catch(() => []);
  const deptName = new Map(departments.map((d) => [d.id, d.name]));

  const users = [];
  let pageToken = '';
  let pages = 0;
  do {
    const data = await callFeishu(cfg, '/open-apis/contact/v3/users', {
      token,
      query: {
        page_size: 50,
        page_token: pageToken,
        department_id: '0',
        department_id_type: 'open_department_id',
        user_id_type: 'open_id',
      },
    });
    for (const u of data.items || []) users.push(u);
    pageToken = data.has_more ? data.page_token : '';
    pages += 1;
  } while (pageToken && pages < 40);

  return users.map((u) => {
    const deptId = (u.department_ids || [])[0] || '';
    const hire = u.join_time ? new Date(Number(u.join_time)) : null;
    return {
      source: 'feishu',
      openId: u.open_id,
      unionId: u.union_id,
      raw: {
        name: u.name,
        enName: u.en_name,
        email: u.email,
        mobile: u.mobile,
        employeeNo: u.employee_no,
        jobTitle: u.job_title,
        leaderUserId: u.leader_user_id,
        departmentIds: u.department_ids,
        isActivated: u.status?.is_activated,
        joinTime: u.join_time,
      },
      employee: {
        employeeNo: String(u.employee_no || u.open_id || '').trim(),
        name: String(u.name || '').trim(),
        department: deptName.get(deptId) || '未分配部门',
        role: String(u.job_title || '').trim() || '未填写岗位',
        level: '',
        hireDate: hire && !Number.isNaN(hire.getTime()) ? hire.toISOString().slice(0, 10) : '',
        status: u.status?.is_resigned ? 'resigned' : 'active',
        employmentType: '全职',
        email: String(u.email || '').trim(),
        phone: String(u.mobile || '').trim(),
        manager: '',
        currentSalary: null,
        salaryPercentile: null,
        basePerformance: null,
        activePip: false,
        disciplineRecord: false,
        tags: ['飞书同步'],
        note: '',
      },
    };
  });
}

/** 连通性测试：只拿一个部门列表，确认凭据和权限都对 */
export async function testConnection(settings) {
  const { token, cfg } = await getTenantToken(settings);
  const data = await callFeishu(cfg, '/open-apis/contact/v3/departments', {
    token,
    query: { parent_department_id: '0', page_size: 1, department_id_type: 'open_department_id' },
  });
  return {
    ok: true,
    departmentsVisible: (data.items || []).length,
    sample: (data.items || [])[0]?.name || null,
    tokenExpiresIn: undefined,
  };
}
