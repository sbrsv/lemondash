import axios, { AxiosInstance } from 'axios';
import { logger } from '../utils/logger';

const LS_BASE_URL = 'https://api.lemonsqueezy.com/v1';

export function createLSClient(apiToken: string): AxiosInstance {
  const client = axios.create({
    baseURL: LS_BASE_URL,
    timeout: 15000,
    headers: {
      Accept: 'application/vnd.api+json',
      'Content-Type': 'application/vnd.api+json',
      Authorization: `Bearer ${apiToken}`,
    },
  });

  // Log errors + handle 429 rate limit with retry
  client.interceptors.response.use(undefined, async (error) => {
    if (error.response) {
      logger.error({
        status: error.response.status,
        url: error.config?.url,
        params: error.config?.params,
        lsErrors: error.response.data?.errors,
        lsMessage: error.response.data?.message,
      }, `LS API error: ${error.response.status} ${error.config?.url}`);
    }
    if (error.response?.status === 429) {
      const retryAfter = parseInt(error.response.headers['retry-after'] || '5', 10);
      logger.warn({ retryAfter }, 'LS API rate limited, retrying...');
      await new Promise((resolve) => setTimeout(resolve, retryAfter * 1000));
      return client.request(error.config);
    }
    throw error;
  });

  return client;
}

/**
 * Parse JSON:API response into flat objects
 */
export function parseJsonApi(response: any): any[] {
  if (!response || !response.data) {
    return [];
  }
  const { data, included } = response;

  const includedMap = new Map<string, any>();
  if (included) {
    for (const item of included) {
      includedMap.set(`${item.type}:${item.id}`, { id: item.id, ...item.attributes });
    }
  }

  const items = Array.isArray(data) ? data : [data];

  return items.map((item) => {
    const flat: any = { id: item.id, ...item.attributes };

    // Resolve relationships
    if (item.relationships) {
      for (const [key, rel] of Object.entries(item.relationships) as any[]) {
        if (rel?.data) {
          if (Array.isArray(rel.data)) {
            flat[key] = rel.data
              .map((r: any) => includedMap.get(`${r.type}:${r.id}`))
              .filter(Boolean);
          } else {
            flat[key] = includedMap.get(`${rel.data.type}:${rel.data.id}`) || {
              id: rel.data.id,
            };
          }
        }
      }
    }

    return flat;
  });
}

/**
 * Parse a single JSON:API resource
 */
export function parseJsonApiSingle(response: any): any {
  return parseJsonApi(response)[0];
}

/**
 * Fetch all pages of a paginated LS API endpoint
 */
export async function fetchAllPages(
  client: AxiosInstance,
  url: string,
  params?: Record<string, any>
): Promise<any[]> {
  const results: any[] = [];
  let nextUrl: string | null = url;
  let isFirst = true;

  while (nextUrl) {
    const response: any = await client.get(nextUrl, isFirst ? { params } : undefined);
    results.push(...parseJsonApi(response.data));
    nextUrl = response.data.links?.next || null;
    isFirst = false;
  }

  return results;
}
