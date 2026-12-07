import { useMemo, useState } from 'react';
import { InternalTicket } from '../types/internal';
import { BarChart, Bike, Calendar, CheckCircle, CircleX, Clock, Phone, User, Wrench } from '../../components/icons';
import { REPORT_PERIODS, ReportPeriod, maintenanceDueList, summarizeTickets } from '../utils/reports';
import { describeDaysLeft, formatServiceDate } from '../../utils/serviceSchedule';

const card = 'bg-white border border-slate-200/70 rounded-2xl sm:rounded-[1.75rem] card-elevated';

/**
 * Owner's Reports: how busy the shop is, what riders book most, missed bookings and
 * motorcycles due for maintenance. Counts only: no sales, because payments stay at the counter.
 */
export default function InternalReportsTab({ tickets }: { tickets: InternalTicket[] }) {
  const [period, setPeriod] = useState<ReportPeriod>('this_month');
  const summary = useMemo(() => summarizeTickets(tickets, period), [tickets, period]);
  const due = useMemo(() => maintenanceDueList(tickets), [tickets]);
  const maxWeek = Math.max(1, ...summary.perWeek.map((w) => w.count));
  const maxService = Math.max(1, ...summary.topServices.map((s) => s.count));

  const stats = [
    { label: 'Online bookings', value: summary.onlineBookings, hint: 'Booked on the website', icon: Calendar },
    { label: 'Walk-ins', value: summary.walkIns, hint: 'Added at the counter', icon: User },
    { label: 'Released', value: summary.released, hint: 'Motorcycles given back', icon: CheckCircle },
    { label: 'Missed drop-offs', value: summary.missed, hint: 'Did not come on their day', icon: Clock },
    { label: 'Cancelled', value: summary.cancelled, hint: 'By the rider or the shop', icon: CircleX },
  ];

  return (
    <div className="space-y-5">
      {/* Period */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-sm text-slate-500">Counts only. Payments are made at the counter, so there are no sales figures here.</p>
        <div className="flex items-center gap-1 bg-white border border-slate-200/70 rounded-full p-1 self-start overflow-x-auto max-w-full">
          {REPORT_PERIODS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPeriod(p.id)}
              aria-pressed={period === p.id}
              className={`px-3.5 py-1.5 rounded-full text-sm whitespace-nowrap transition cursor-pointer ${
                period === p.id ? 'bg-orange-500 text-white font-semibold' : 'text-slate-600 hover:bg-slate-50 font-medium'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Numbers */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 sm:gap-4">
        {stats.map((stat) => {
          const Icon = stat.icon;
          return (
            <div key={stat.label} className={`${card} p-4 sm:p-5`}>
              <div className="flex items-start justify-between gap-2">
                <span className="text-xs sm:text-sm font-medium text-slate-500">{stat.label}</span>
                <span className="w-9 h-9 rounded-xl bg-orange-50 text-orange-600 flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4" />
                </span>
              </div>
              <div className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-900 mt-1 tabular-nums">{stat.value}</div>
              <p className="text-[11px] sm:text-xs text-slate-400 mt-1">{stat.hint}</p>
            </div>
          );
        })}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Bookings per week */}
        <section className={`${card} p-5 sm:p-6 space-y-4`}>
          <div className="flex items-center gap-2">
            <BarChart className="w-4 h-4 text-orange-500" />
            <h3 className="font-display font-bold text-slate-900">Bookings and walk-ins per week</h3>
          </div>
          {summary.perWeek.length === 0 ? (
            <p className="text-sm text-slate-400">No weeks in this period yet.</p>
          ) : (
            <ul className="space-y-2" aria-label="Bookings and walk-ins per week">
              {summary.perWeek.map((w) => (
                <li key={w.label} className="flex items-center gap-3 text-sm">
                  <span className="w-20 shrink-0 text-slate-500 tabular-nums">Wk of {w.label}</span>
                  <span className="flex-1 h-3 rounded-full bg-slate-100 overflow-hidden">
                    <span className="block h-full rounded-full bg-orange-500" style={{ width: `${(w.count / maxWeek) * 100}%` }} />
                  </span>
                  <span className="w-8 text-right font-semibold text-slate-800 tabular-nums">{w.count}</span>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Most booked services */}
        <section className={`${card} p-5 sm:p-6 space-y-4`}>
          <div className="flex items-center gap-2">
            <Wrench className="w-4 h-4 text-orange-500" />
            <h3 className="font-display font-bold text-slate-900">Most booked services</h3>
          </div>
          {summary.topServices.length === 0 ? (
            <p className="text-sm text-slate-400">No services booked in this period.</p>
          ) : (
            <ol className="space-y-2">
              {summary.topServices.map((s, i) => (
                <li key={s.name} className="flex items-center gap-3 text-sm">
                  <span className="w-5 shrink-0 text-slate-400 tabular-nums">{i + 1}</span>
                  <span className="w-36 sm:w-44 shrink-0 text-slate-800 truncate" title={s.name}>
                    {s.name}
                  </span>
                  <span className="flex-1 h-3 rounded-full bg-slate-100 overflow-hidden">
                    <span className="block h-full rounded-full bg-orange-400" style={{ width: `${(s.count / maxService) * 100}%` }} />
                  </span>
                  <span className="w-8 text-right font-semibold text-slate-800 tabular-nums">{s.count}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      {/* Maintenance due */}
      <section className={`${card} p-5 sm:p-6 space-y-4`}>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
          <div className="flex items-center gap-2">
            <Bike className="w-4 h-4 text-orange-500" />
            <h3 className="font-display font-bold text-slate-900">Motorcycles due for maintenance ({due.length})</h3>
          </div>
          <p className="text-xs text-slate-400">Overdue or due within 14 days. Riders also get an email reminder.</p>
        </div>
        {due.length === 0 ? (
          <p className="text-sm text-slate-400">No motorcycle is due right now.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs text-slate-400 border-b border-slate-100">
                <tr>
                  <th className="py-2 pr-4 font-medium">Motorcycle</th>
                  <th className="py-2 pr-4 font-medium">Owner</th>
                  <th className="py-2 pr-4 font-medium">Last service</th>
                  <th className="py-2 font-medium">Due</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {due.map((d) => (
                  <tr key={`${d.plate}-${d.dueDate.getTime()}`}>
                    <td className="py-2.5 pr-4">
                      <span className="block font-semibold text-slate-900">{d.plate}</span>
                      <span className="block text-xs text-slate-500">{d.model}</span>
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="block text-slate-800">{d.owner}</span>
                      {d.phone && d.phone !== 'N/A' && (
                        <a href={`tel:${d.phone}`} className="text-xs text-slate-500 hover:text-orange-600 inline-flex items-center gap-1">
                          <Phone className="w-3 h-3" />
                          {d.phone}
                        </a>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 text-slate-600 whitespace-nowrap">{formatServiceDate(d.lastService)}</td>
                    <td className="py-2.5 whitespace-nowrap">
                      <span className="block font-semibold text-slate-900">{formatServiceDate(d.dueDate)}</span>
                      <span className={`text-xs font-semibold ${d.daysLeft < 0 ? 'text-rose-600' : 'text-amber-700'}`}>
                        {describeDaysLeft(d.daysLeft)}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
