// Приветствие по времени суток (раздел 5).

export function greeting(hour) {
  if (hour >= 5 && hour <= 11) return 'Доброе утро';
  if (hour >= 12 && hour <= 17) return 'Добрый день';
  if (hour >= 18 && hour <= 22) return 'Добрый вечер';
  return 'Доброй ночи';
}
