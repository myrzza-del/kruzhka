// Общие заготовки для модульных тестов слоя данных.

/** Хранилище в памяти с тем же интерфейсом, что у адаптера платформы. */
export function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    failNextSet: false,
    async get(k) {
      return map.has(k) ? map.get(k) : null;
    },
    async set(k, value) {
      if (this.failNextSet) {
        this.failNextSet = false;
        throw new Error('диск переполнен');
      }
      map.set(k, String(value));
    },
    async remove(k) {
      map.delete(k);
    },
  };
}

/** Часы, которые двигает тест. */
export function fakeClock(iso = '2026-11-29T09:00:00.000Z') {
  let t = Date.parse(iso);
  const clock = () => new Date(t);
  clock.set = (next) => { t = Date.parse(next); };
  clock.advanceDays = (n) => { t += n * 86_400_000; };
  return clock;
}

/** Предсказуемые UUID v4. */
export function seqIds() {
  let n = 0;
  return () => {
    n += 1;
    return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  };
}
