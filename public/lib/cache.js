/**
 * 极小的跨模块缓存：壳层拉到的总览数据，首屏页面直接复用，
 * 避免一次启动连发三次 /api/overview。
 */
let overview = null;
let overviewAt = 0;

export function setOverview(data) {
  overview = data;
  overviewAt = Date.now();
}

/** 取一次并清空（一份数据只消费一次），过期返回 null */
export function takeOverview(maxAgeMs = 5000) {
  if (!overview) return null;
  const fresh = Date.now() - overviewAt < maxAgeMs;
  const value = overview;
  overview = null;
  overviewAt = 0;
  return fresh ? value : null;
}
