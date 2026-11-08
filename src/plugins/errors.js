// Central JSON error envelope: every failure (thrown ApiError, Fastify
// validation error, unexpected crash, unknown route) is rendered as
// { error: { code, message } } so clients only ever parse one shape.

class ApiError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
  }
}

function errorPayload(code, message) {
  return { error: { code, message } };
}

function registerErrorHandler(app) {
  app.setErrorHandler((error, request, reply) => {
    const statusCode =
      Number.isInteger(error.statusCode) && error.statusCode >= 400
        ? error.statusCode
        : 500;

    if (statusCode >= 500) {
      request.log.error(error);
    }

    const code =
      error.code && typeof error.code === "string"
        ? error.code
        : statusCode === 404
          ? "NOT_FOUND"
          : statusCode >= 500
            ? "INTERNAL_ERROR"
            : "BAD_REQUEST";

    const message =
      error instanceof ApiError || statusCode < 500
        ? String(error.message || "Bad request")
        : "Internal server error";

    reply.code(statusCode).send(errorPayload(code, message));
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send(errorPayload("NOT_FOUND", `Route ${request.method} ${request.url} does not exist`));
  });
}

module.exports = { ApiError, registerErrorHandler };
