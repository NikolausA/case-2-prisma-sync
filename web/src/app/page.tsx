import {
  EventsTable,
  type SourceFilter,
  type WebhookEventRow,
} from "@/components/EventsTable";

interface EventsApiResponse {
  data: WebhookEventRow[];
  page: number;
  take: number;
  total: number;
  totalPages: number;
}

interface PageProps {
  searchParams: Promise<{ page?: string; source?: string }>;
}

function parseSource(raw?: string): SourceFilter {
  if (raw === "bitrix24" || raw === "amocrm") {
    return raw;
  }
  return "all";
}

export default async function HomePage({ searchParams }: PageProps) {
  const params = await searchParams;
  const parsedPage = Number(params.page);
  const page = Number.isInteger(parsedPage) && parsedPage > 0 ? parsedPage : 1;
  const source = parseSource(params.source);
  const apiUrl = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3000";

  const query = new URLSearchParams({ page: String(page) });
  if (source !== "all") {
    query.set("source", source);
  }

  let payload: EventsApiResponse = {
    data: [],
    page,
    take: 20,
    total: 0,
    totalPages: 1,
  };
  let loadError: string | null = null;

  try {
    const res = await fetch(`${apiUrl}/api/events?${query.toString()}`, {
      cache: "no-store",
    });
    if (!res.ok) {
      loadError = `Бэкенд вернул HTTP ${res.status}`;
    } else {
      payload = (await res.json()) as EventsApiResponse;
    }
  } catch {
    loadError = "Не удалось подключиться к бэкенду на порту 3000";
  }

  return (
    <main className="mx-auto max-w-6xl space-y-6 p-6">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold text-slate-900">
          Журнал вебхуков CRM
        </h1>
        <p className="text-sm text-slate-600">
          Идемпотентный приём и синхронизация событий Битрикс24 / amoCRM
        </p>
      </header>

      {loadError ? (
        <div className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          {loadError}
        </div>
      ) : null}

      <EventsTable
        apiUrl={apiUrl}
        items={payload.data}
        page={payload.page}
        total={payload.total}
        totalPages={payload.totalPages}
        source={source}
      />
    </main>
  );
}
