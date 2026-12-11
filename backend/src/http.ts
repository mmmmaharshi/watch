import { Context, Effect, Layer, Schema } from "effect";

export class HttpError extends Schema.TaggedError<HttpError>()("HttpError", {
  url: Schema.String,
  status: Schema.optional(Schema.Int),
}) {}

export interface HttpShape {
  readonly getText: (
    url: string,
    headers?: Record<string, string>,
  ) => Effect.Effect<string, HttpError>;
  // Answers from the response status alone and drops the body. A provider that
  // checks nothing but "2xx" does not need to download a large player page.
  readonly getOk: (url: string) => Effect.Effect<void, HttpError>;
  readonly getJson: <A>(
    url: string,
    schema: Schema.ConstraintDecoder<A>,
    headers?: Record<string, string>,
  ) => Effect.Effect<A, HttpError>;
}

const make = (
  getText: HttpShape["getText"],
  getOk: HttpShape["getOk"] = (url) => getText(url).pipe(Effect.asVoid),
): HttpShape => ({
  getText,
  getOk,
  // Bodies are untrusted, so the caller's Schema validates them.
  getJson: <A>(
    url: string,
    schema: Schema.ConstraintDecoder<A>,
    headers?: Record<string, string>,
  ) =>
    getText(url, headers).pipe(
      Effect.flatMap((text) =>
        Effect.try({
          try: () => Schema.decodeUnknownSync(schema)(JSON.parse(text) as unknown),
          catch: () => new HttpError({ url }),
        }),
      ),
    ),
});

const request = (url: string, headers?: Record<string, string>) =>
  Effect.tryPromise({
    // The signal aborts the socket when a race loser is interrupted.
    try: (signal) => fetch(url, headers === undefined ? { signal } : { headers, signal }),
    catch: () => new HttpError({ url }),
  });

const fetchText: HttpShape["getText"] = (url, headers) =>
  Effect.gen(function* () {
    const response = yield* request(url, headers);
    if (!response.ok) {
      return yield* new HttpError({ url, status: response.status });
    }
    return yield* Effect.tryPromise({
      try: () => response.text(),
      catch: () => new HttpError({ url, status: response.status }),
    });
  });

const fetchOk: HttpShape["getOk"] = (url) =>
  Effect.gen(function* () {
    const response = yield* request(url);
    const body = response.body;
    if (body !== null) {
      // The status is already known, so a cancel failure cannot change the answer.
      yield* Effect.tryPromise(() => body.cancel()).pipe(Effect.ignore);
    }
    if (!response.ok) {
      return yield* new HttpError({ url, status: response.status });
    }
  });

export class Http extends Context.Service<Http, HttpShape>()("watch/backend/Http") {
  // The stub reads the body by default, so a test that does not care about the
  // status path does not need a second route table.
  static readonly stubLayer = (
    getText: HttpShape["getText"],
    getOk?: HttpShape["getOk"],
  ): Layer.Layer<Http> => Layer.succeed(Http, make(getText, getOk));

  static readonly fetchLayer = Layer.succeed(Http, make(fetchText, fetchOk));
}
