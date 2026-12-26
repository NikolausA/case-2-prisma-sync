"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

export type EventStatus = "PENDING" | "PROCESSED" | "FAILED";
export type SourceFilter = "all" | "bitrix24" | "amocrm";

export interface WebhookEventRow {
  id: number;
  idempotencyKey: string;
  source: string;
  eventType: string;
  status: EventStatus;
  errorMessage: string | null;
  createdAt: string;
}

interface EventsTableProps {
  apiUrl: string;
  items: WebhookEventRow[];
  page: number;
  total: number;
  totalPages: number;
  source: SourceFilter;
}

const STATUS_BADGE: Record<EventStatus, string> = {
  PENDING: "bg-amber-100 text-amber-800",
  PROCESSED: "bg-emerald-100 text-emerald-800",
  FAILED: "bg-red-100 text-red-800",
};

export function EventsTable({
  apiUrl,
  items,
  page,
  total,
  totalPages,
  source,
}: EventsTableProps) {
  const router = useRouter();
  const [retryingId, setRetryingId] = useState<number | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);

  const navigate = (nextPage: number, nextSource: SourceFilter) => {
    const params = new URLSearchParams();
    params.set("page", String(nextPage));
    if (nextSource !== "all") {
      params.set("source", nextSource);
    }
    router.push(`/?${params.toString()}`);
  };

  const handleRetry = async (id: number) => {
    setRetryingId(id);
    setRetryError(null);
    try {
      const res = await fetch(`${apiUrl}/api/events/${id}/retry`, {
        method: "POST",
      });
      if (!res.ok) {
        setRetryError(`Ошибка повтора события #${id}: HTTP ${res.status}`);
        return;
      }
      router.refresh();
    } catch {
      setRetryError(`Не удалось связаться с API при повторе события #${id}`);
    } finally {
      setRetryingId(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          {(["all", "bitrix24", "amocrm"] as const).map((item) => (
            <button
              key={item}
              type="button"
              onClick={() => navigate(1, item)}
              className={`rounded border px-3 py-1.5 text-sm font-medium ${
                source === item
                  ? "border-slate-900 bg-slate-900 text-white"
                  : "border-slate-300 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              {item === "all" ? "Все" : item}
            </button>
          ))}
        </div>
        <p className="text-sm text-slate-600">Всего записей: {total}</p>
      </div>

      {retryError ? (
        <div className="rounded border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
          {retryError}
        </div>
      ) : null}

      <div className="overflow-x-auto rounded border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-left text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="px-3 py-2 font-medium">ID</th>
              <th className="px-3 py-2 font-medium">Idempotency Key</th>
              <th className="px-3 py-2 font-medium">Источник</th>
              <th className="px-3 py-2 font-medium">Событие</th>
              <th className="px-3 py-2 font-medium">Статус</th>
              <th className="px-3 py-2 font-medium">Ошибка</th>
              <th className="px-3 py-2 font-medium">Действие</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.length === 0 ? (
              <tr>
                <td
                  colSpan={7}
                  className="px-3 py-6 text-center text-slate-500"
                >
                  Событий пока нет
                </td>
              </tr>
            ) : (
              items.map((row) => (
                <tr key={row.id}>
                  <td className="px-3 py-2 font-mono text-xs">{row.id}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {row.idempotencyKey}
                  </td>
                  <td className="px-3 py-2">{row.source}</td>
                  <td className="px-3 py-2 font-mono text-xs">
                    {row.eventType}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`inline-block rounded px-2 py-0.5 text-xs font-medium ${STATUS_BADGE[row.status]}`}
                    >
                      {row.status}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-600">
                    {row.errorMessage ?? "—"}
                  </td>
                  <td className="px-3 py-2">
                    {row.status === "FAILED" ? (
                      <button
                        type="button"
                        disabled={retryingId === row.id}
                        onClick={() => handleRetry(row.id)}
                        className="rounded border border-slate-300 px-2.5 py-1 text-xs font-medium hover:bg-slate-50 disabled:opacity-50"
                      >
                        {retryingId === row.id ? "Повтор..." : "Повторить"}
                      </button>
                    ) : (
                      <span className="text-xs text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-sm text-slate-600">
        <span>
          Страница {page} из {Math.max(1, totalPages)}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => navigate(page - 1, source)}
            className="rounded border border-slate-300 px-3 py-1 hover:bg-slate-50 disabled:opacity-40"
          >
            Назад
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => navigate(page + 1, source)}
            className="rounded border border-slate-300 px-3 py-1 hover:bg-slate-50 disabled:opacity-40"
          >
            Вперёд
          </button>
        </div>
      </div>
    </div>
  );
}
