import { redirect } from "next/navigation";

// The manga section was removed from the site; old links return to the home
// page instead of a dead route.
export default function MangaPage() {
  redirect("/");
}
