import React, { useEffect, useState, type FormEvent } from 'react';
import { usageOperations, type OperationCost, type UsageDashboard, type UsagePeriod } from '../shared/api-usage.ts';
import type { ProductionMetrics } from '../shared/production-metrics.ts';
import { api, brandPath, message } from './api.ts';

const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 4 });
const date = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', dateStyle: 'medium', timeStyle: 'short' });
const count = new Intl.NumberFormat('en-US');
const usd = (value: number) => value > 0 && value < 0.0001 ? '<$0.0001' : currency.format(value);

export function costLabel(cost: OperationCost) {
  if (cost.outcome === 'running') return 'In progress';
  if (cost.estimatedUsd === null) return cost.knownUsd ? 'Incomplete · ' + usd(cost.knownUsd) + ' estimated so far' : 'Estimate unavailable';
  if (!cost.requests) return cost.errorCode === 'api_spend_limit' || cost.errorCode === 'api_pricing_unknown'
    ? 'Blocked before request' : 'No OpenAI requests';
  if (cost.rejectedRequests === cost.requests) return 'Rejected by OpenAI';
  return 'Est. ' + usd(cost.estimatedUsd);
}

function blockMessage(cost: OperationCost) {
  const block = cost.blockedBy;
  if (!block) return '';
  const remaining = Math.max(0, block.limitUsd - block.countedUsd);
  return `The ${block.period} limit had ${usd(remaining)} left. The request needed ${usd(block.requestedUsd)}.`;
}

export function UsageFeedback({ cost }: { cost?: OperationCost | null }) {
  if (!cost) return null;
  const missing = [
    cost.blockedBy && blockMessage(cost),
    !cost.blockedBy && cost.outcome === 'partial' && (cost.errorCode === 'api_spend_limit' || cost.errorCode === 'api_pricing_unknown') && 'Some AI work was blocked by the app limit',
    cost.missingUsage > 0 && 'Usage missing on ' + cost.missingUsage + (cost.missingUsage === 1 ? ' request' : ' requests'),
    cost.unknownModels.length > 0 && 'Pricing unavailable for ' + cost.unknownModels.join(', ')].filter(Boolean).join(' · ');
  return <span className="operation-cost">{usageOperations[cost.operation]} · {costLabel(cost)}{missing && ' · ' + missing}</span>;
}

function Period({ label, period }: { label: string; period: UsagePeriod }) {
  return <div className="usage-period">
    <h3>{label}</h3>
    <strong>{period.knownUsd === 0 && period.incompleteOperations ? 'Estimate incomplete' : usd(period.knownUsd)}</strong>
    <p>{period.operations} {period.operations === 1 ? 'operation' : 'operations'}
      {period.averageUsd !== null && ' · ' + usd(period.averageUsd) + ' avg.'}</p>
    {period.incompleteOperations > 0 && <p className="usage-incomplete">{period.incompleteOperations} {period.incompleteOperations === 1 ? 'estimate' : 'estimates'} incomplete</p>}
    {period.limitUsd !== null && <p>{usd(period.guardedUsd)} counted toward {usd(period.limitUsd)} limit · {usd(Math.max(0, period.limitUsd - period.guardedUsd))} left</p>}
    {period.warning !== null && <p className="usage-incomplete" role="status">{period.warning === 100 ? 'Spending limit reached' : period.warning + '% spending warning'}</p>}
  </div>;
}

export function Insights({ publication }: { publication?: { id: string; name: string } }) {
  const [metrics, setMetrics] = useState<ProductionMetrics>();
  const [metricsError, setMetricsError] = useState('');
  const publicationId = publication?.id;
  useEffect(() => {
    if (!publicationId) return;
    const controller = new AbortController();
    api<ProductionMetrics>(brandPath(publicationId) + '/production-metrics', { signal: controller.signal })
      .then(setMetrics).catch(error => { if (!controller.signal.aborted) setMetricsError(message(error)); });
    return () => controller.abort();
  }, [publicationId]);

  const [summary, setSummary] = useState<UsageDashboard | null>(null);
  const [daily, setDaily] = useState('');
  const [monthly, setMonthly] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  function load(result: UsageDashboard) {
    setSummary(result);
    setDaily(result.limits.dailyUsd === null ? '' : String(result.limits.dailyUsd));
    setMonthly(result.limits.monthlyUsd === null ? '' : String(result.limits.monthlyUsd));
  }
  useEffect(() => {
    const controller = new AbortController();
    api<UsageDashboard>('/usage', { signal: controller.signal }).then(load)
      .catch(error => { if (!controller.signal.aborted) setError(message(error)); });
    return () => controller.abort();
  }, []);
  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true); setError(''); setSaved(false);
    try {
      load(await api<UsageDashboard>('/usage/limits', { method: 'PUT', body: {
        dailyUsd: daily ? Number(daily) : null, monthlyUsd: monthly ? Number(monthly) : null,
      } }));
      setSaved(true);
    } catch (error) { setError(message(error)); } finally { setBusy(false); }
  }
  return <main className="page secondary-page usage-page" id="main-content">
    <div className="page-heading"><div><h1>Insights<span>.</span></h1><p className="section-guide">Track production for this publication and API costs across the workspace.</p></div></div>
    {publication && <section className="intelligence-panel publication-metrics" aria-label="Publication production">
      <h2>{publication.name} production</h2>
      {metricsError && <p className="error" role="alert">{metricsError}</p>}
      {metrics && <>
        <div className="metric-strip">{[
          ['Shortlisted', metrics.shortlisted], ['Selected for Studio', metrics.selected], ['Eligible images', metrics.eligible], ['Packages', metrics.completed],
        ].map(([label, value]) => <div key={label}><strong>{value}</strong><span>{label}</span></div>)}</div>
        <p className="note">Latest photo runs · {metrics.failures.source} source · {metrics.failures.file} file · {metrics.failures.resolution} resolution · {metrics.failures.relevance} match · {metrics.failures.reuse} reuse issues</p>
        <details className="sources"><summary>Estimated cost per result</summary>
          <p className="note">Logged publication spending divided by outcomes on retained stories.</p>
          <dl className="publication-facts">
            {([['Shortlisted idea', metrics.spend.perIdea], ['Relevant file', metrics.spend.perRelevant], ['Eligible image', metrics.spend.perEligible], ['Completed package', metrics.spend.perPackage]] as const)
              .map(([label, value]) => <React.Fragment key={label}><dt>{label}</dt><dd>{value === null ? '—' : usd(value)}</dd></React.Fragment>)}
          </dl>
        </details>
      </>}
    </section>}
    <section aria-labelledby="api-usage" className="usage-section">
      <h2 id="api-usage">API Usage</h2>
      <p className="note">App estimates in USD across all brands. Official OpenAI billing may differ. Daily and monthly totals use Eastern time and the operation’s start date.</p>
      {error && <p className="error" role="alert">{error}</p>}
      {!summary && !error && <p role="status">Loading usage…</p>}
      {summary && <>
        <div className="usage-periods">
          <Period label="Today" period={summary.daily} />
          <Period label="This month" period={summary.monthly} />
        </div>
        <form className="usage-limits" onSubmit={save}>
          <h3>App spending limits</h3>
          <p className="note">Leave a limit blank to turn it off. Limits include pending and unconfirmed estimates. An in-flight request can cost more than reserved.</p>
          {summary.inFlightUsd > 0 && <p className="note">{usd(summary.inFlightUsd)} currently reserved for active requests.</p>}
          <div className="usage-fields">
            <label>Daily limit (USD)<input type="number" min=".01" max="100000" step=".01" value={daily} disabled={busy} onChange={event => { setDaily(event.target.value); setSaved(false); }} placeholder="No limit" /></label>
            <label>Monthly limit (USD)<input type="number" min=".01" max="100000" step=".01" value={monthly} disabled={busy} onChange={event => { setMonthly(event.target.value); setSaved(false); }} placeholder="No limit" /></label>
            <button className="button primary" disabled={busy}>{busy ? 'Saving…' : 'Save limits'}</button>
          </div>
          {saved && <p role="status" className="note">Spending limits saved.</p>}
        </form>
        <section className="usage-detail">
          <h3>Monthly breakdown</h3>
          <p className="note">Averages use operations with a complete estimate. Recording starts with this release.</p>
          {summary.breakdown.length ? <div className="usage-table-wrap"><table>
            <thead><tr><th scope="col">Operation</th><th scope="col">Finished</th><th scope="col">Requests</th><th scope="col">Web searches</th><th scope="col">Estimated spend</th><th scope="col">Avg. cost</th></tr></thead>
            <tbody>{summary.breakdown.map(row => <tr key={row.operation}>
              <th scope="row">{usageOperations[row.operation]}</th><td data-label="Finished">{row.operations}</td><td data-label="Requests">{row.requests}</td><td data-label="Web searches">{row.webSearches}</td>
              <td data-label="Estimated spend">{!row.knownUsd && row.incompleteOperations ? 'Unavailable' : usd(row.knownUsd)}{row.incompleteOperations ? ' · ' + row.incompleteOperations + ' incomplete' : ''}</td>
              <td data-label="Avg. cost">{row.averageUsd === null ? '—' : usd(row.averageUsd)}</td>
            </tr>)}</tbody>
          </table></div> : <p className="note">No operations recorded this month.</p>}
        </section>
        <section className="usage-detail">
          <h3>Recent activity</h3>
          {summary.recent.length ? <ul className="usage-activity">{summary.recent.map(row => <li key={row.id}>
            <div><strong>{usageOperations[row.operation]}</strong><span>{row.outcome} · {costLabel(row)}</span></div>
            {row.blockedBy && <p>{blockMessage(row)}</p>}
            <details className="sources">
              <summary>{date.format(new Date(row.startedAt))}{row.presetId ? ' · ' + row.presetId : ''}</summary>
              <p>{row.brandId ? row.brandId + ' · ' : ''}{row.models.join(', ') || 'No model requested'}
                {row.durationMs !== null && ' · ' + (row.durationMs / 1000).toFixed(1) + ' s'}{row.errorCode && ' · ' + row.errorCode}</p>
              <p>{count.format(row.requests)} requests · {count.format(row.webSearches)} web searches
                {row.rejectedRequests > 0 && ' · ' + row.rejectedRequests + ' rejected by OpenAI'}
                {row.estimatedSearchResponses > 0 && ' · search count estimated'}</p>
              <p>{count.format(row.inputTokens)} reported input tokens ({count.format(row.cachedInputTokens)} cached) · {count.format(row.outputTokens)} reported output tokens
                {row.reasoningTokens > 0 && ' (' + count.format(row.reasoningTokens) + ' reasoning)'}</p>
              {(row.missingUsage > 0 || row.unknownModels.length > 0) && <UsageFeedback cost={row} />}
            </details>
          </li>)}</ul> : <p className="note">No API activity recorded yet.</p>}
        </section>
      </>}
    </section>
  </main>;
}
