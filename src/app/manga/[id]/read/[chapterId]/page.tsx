import { redirect } from "next/navigation";

// The manga section was removed from the site.
export default function MangaReaderPage() {
  redirect("/");
}
