/**
 * 第三方库的按需加载：都不进首屏关键路径。
 * - ECharts（1.1MB）在第一次需要画图时加载，加载前 initChart 会自动排队
 * - XLSX（880KB）只在打开导入弹窗时加载
 */

let echartsPromise = null;

export function ensureECharts() {
  if (window.echarts) return Promise.resolve(window.echarts);
  if (!echartsPromise) {
    echartsPromise = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = '/vendor/echarts.min.js';
      el.async = true;
      el.onload = () => (window.echarts ? resolve(window.echarts) : reject(new Error('echarts missing')));
      el.onerror = () => { echartsPromise = null; reject(new Error('echarts load failed')); };
      document.head.appendChild(el);
    });
  }
  return echartsPromise;
}

// 页面一解析完就开始下载，但不阻塞渲染
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => { ensureECharts().catch(() => {}); }, { once: true });
} else {
  ensureECharts().catch(() => {});
}

let xlsxPromise = null;

export function ensureXLSXLib() {
  if (window.XLSX) return Promise.resolve(window.XLSX);
  if (!xlsxPromise) {
    xlsxPromise = new Promise((resolve, reject) => {
      const el = document.createElement('script');
      el.src = '/vendor/xlsx.full.min.js';
      el.async = true;
      el.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new Error('xlsx missing')));
      el.onerror = () => { xlsxPromise = null; reject(new Error('xlsx load failed')); };
      document.head.appendChild(el);
    });
  }
  return xlsxPromise;
}
