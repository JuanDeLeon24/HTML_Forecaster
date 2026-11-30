function combosList(c) {
  if (!c || !c.length) return '<div class="muted text-sm">Ninguna combinación supera el 45% de probabilidad conjunta.</div>';
  return c.map((x) => {
    const riskClass = x.riskLevel === 'high' ? 'risk-high' : x.riskLevel === 'medium' ? 'risk-medium' : 'risk-low';
    const riskIcon = x.riskLevel === 'high' ? '⚠️' : x.riskLevel === 'medium' ? '⚠️' : '✅';
    const riskText = x.riskLevel === 'high' ? 'ALTO RIESGO' : x.riskLevel === 'medium' ? 'RIESGO MEDIO' : 'SEGURO';
    const issuesHtml = x.compatibilityIssues?.length ? '<div class="text-xs text-red-600 mt-1">' + x.compatibilityIssues.map(i => '• ' + i.reason).join(' · ') + '</div>' : '';
    const pct = (n) => (n * 100).toFixed(1) + '%';
    const pbar = (p) => '<div class="text-xs muted num" style="background:var(--border);height:6px;border-radius:3px;overflow:hidden;"><div style="height:100%;width:' + Math.round((p || 0) * 100) + '%;background:var(--good)"></div></div>';
    const num = (n) => Number.isFinite(n) ? n.toFixed(1) : '—';
    return '<div class="mb-3"><div class="text-sm font-medium">' + HF.esc(x.label) + '</div>' +
      '<div class="text-xs muted num">Conjunta ' + pct(x.joint, 1) + ' · producto ingenuo ' + pct(x.naiveProduct, 1) + ' · riesgo ' + HF.esc(x.risk) + ' · cuota justa ' + num(x.fairOdds) + '</div>' +
      '<div class="text-xs ' + (riskLevel === 'high' ? 'text-red-600' : riskLevel === 'medium' ? 'text-yellow-600' : 'text-green-600') + '">' + riskIcon + ' ' + riskText + '</div>' +
      issuesHtml + pbar(x.joint) + '</div>';
  }).join('');
}