import { useEffect, useState } from "react";

// { "Batangas": { "Lipa City": ["Adya", ...] } } is a separate file that loads
// the first time the delivery form opens, so it never slows down the rest of the app.
let cache = null;

export function usePhAddress() {
  const [data, setData] = useState(cache);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (cache) return undefined;
    let live = true;
    import("../data/ph-address.json")
      .then((m) => {
        cache = m.default;
        if (live) setData(cache);
      })
      .catch(() => live && setFailed(true));
    return () => { live = false; };
  }, []);

  return { data, failed };
}