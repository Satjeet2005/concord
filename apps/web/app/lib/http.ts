import type { ProblemCode, Role } from './types';

/** An RFC 9457 problem+json response. `code` is the stable machine-readable value. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ProblemCode | string,
    message: string,
    /** Which limit a RATE_LIMITED answer is about, e.g. `visitor-daily` (Ask's demo cap). */
    readonly scope?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export async function toApiError(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as {
      code?: string;
      detail?: string;
      title?: string;
      scope?: string;
    };
    return new ApiError(
      res.status,
      body.code ?? 'INTERNAL',
      body.detail ?? body.title ?? res.statusText,
      body.scope,
    );
  } catch {
    return new ApiError(
      res.status,
      res.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'INTERNAL',
      res.statusText,
    );
  }
}

/** Throws ApiError for any non-2xx response; returns the response otherwise. */
export async function ok(res: Response): Promise<Response> {
  if (!res.ok) throw await toApiError(res);
  return res;
}

/** The sentence a person reads. 403 and 409 are expected in normal use, so they get plain wording. */
export function describeApiError(err: unknown, role?: Role): string {
  if (!(err instanceof ApiError))
    return 'Could not reach the server. Check your connection and try again.';
  switch (err.code) {
    case 'FORBIDDEN_ROLE':
      return role
        ? `A ${role} can't do this. It needs a higher role or a larger approval limit; switch role in the header.`
        : "Your role can't do this.";
    case 'INVALID_STATE':
      return 'Another reviewer already acted on this invoice. Its status has been refreshed.';
    case 'UNAUTHORIZED':
      return 'Your session token is missing or not recognised. Pick a role and enter its token.';
    case 'PAYLOAD_TOO_LARGE':
      return 'That file is over the 1.9 MB limit and was not uploaded.';
    case 'RATE_LIMITED':
      return 'Too many requests. Wait a moment and try again.';
    case 'NOT_FOUND':
      return 'That item no longer exists.';
    case 'VALIDATION_FAILED':
      return `The server rejected the request: ${err.message}`;
    default:
      return 'Something went wrong on the server. Try again.';
  }
}
