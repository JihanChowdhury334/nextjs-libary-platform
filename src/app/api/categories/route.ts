import { allCategories } from "@/lib/events";
import { ok, serverError } from "@/lib/api";

export async function GET() {
  try {
    return ok({ categories: await allCategories() });
  } catch (error) {
    return serverError("GET /api/categories", error);
  }
}
