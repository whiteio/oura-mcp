const BASE_URL = "https://api.ouraring.com/v2/usercollection";

/** Max pages to follow per range query — backstop against runaway pagination. */
const MAX_PAGES = 20;

export class OuraApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "OuraApiError";
  }
}

interface PaginatedResponse<T> {
  data: T[];
  next_token: string | null;
}

export class OuraClient {
  constructor(private readonly token: string) {}

  private async request<T>(
    endpoint: string,
    params: Record<string, string | undefined>,
  ): Promise<T> {
    const url = new URL(`${BASE_URL}/${endpoint}`);
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined) url.searchParams.set(key, value);
    }

    const res = await fetch(url, {
      headers: { Authorization: `Bearer ${this.token}` },
    });

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      if (res.status === 401) {
        throw new OuraApiError(
          401,
          "Oura API rejected the token. Check OURA_PERSONAL_ACCESS_TOKEN — create a new token at https://cloud.ouraring.com/personal-access-tokens",
        );
      }
      if (res.status === 429) {
        throw new OuraApiError(429, "Oura API rate limit reached. Try again in a few minutes.");
      }
      throw new OuraApiError(res.status, `Oura API error ${res.status}: ${body.slice(0, 300)}`);
    }

    return (await res.json()) as T;
  }

  /** Fetch a single (non-paginated) document, e.g. personal_info. */
  async fetchOne<T>(endpoint: string): Promise<T> {
    return this.request<T>(endpoint, {});
  }

  /** Fetch all records in a range, auto-following next_token pagination. */
  async fetchAll<T>(
    endpoint: string,
    params: Record<string, string | undefined>,
  ): Promise<T[]> {
    const records: T[] = [];
    let nextToken: string | undefined;

    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await this.request<PaginatedResponse<T>>(endpoint, {
        ...params,
        next_token: nextToken,
      });
      records.push(...res.data);
      if (!res.next_token) break;
      nextToken = res.next_token;
    }

    return records;
  }
}
