/** How the demo API answers. `body` with an optional `status`, or a thrown `ApiError`. */

export class ApiError extends Error {
  constructor(status, detail) {
    super(typeof detail === "string" ? detail : "Invalid request");
    Object.assign(this, { status, detail });
  }
}
export const invalid = (field, msg) => new ApiError(422, [{ type: "value_error", loc: ["body", field], msg }]);

export const ok = (body) => ({ body });
export const found = (list, id, key = "id") => {
  const row = list.find((item) => String(item[key]) === id);
  if (!row) throw new ApiError(404, `${id} not found`);
  return ok(row);
};
