'use client'

import { useLocale } from './LocaleProvider'
import type { MessageKey } from '../lib/ui-copy'
import { getUiCopy as defaultBaseCopy } from '../lib/ui-copy'
import { translateMessage } from '../lib/ui-i18n'

const russianCopy: Record<string, string> = {
  'Title, author or ISBN': 'Название, автор или ISBN',
  'Title, author, ISBN-10 or ISBN-13': 'Название, автор, ISBN-10 или ISBN-13',
  'Search catalog': 'Искать в каталоге', Search: 'Искать',
  'Search in {value0}s': 'Искать через {value0} с',
  'Search titles': 'Поиск тайтлов', 'About this title': 'О тайтле', 'Media type': 'Тип мультимедиа', Source: 'Источник',
  'Preview {value0}': 'Посмотреть: {value0}',
  Anime: 'Аниме', Manga: 'Манга', Movie: 'Фильм', Series: 'Сериал',
  'Anime movie': 'Аниме-фильм', 'Anime TV series': 'Аниме-сериал', 'Anime season': 'Сезон аниме',
  'Clear catalog search': 'Очистить поиск по каталогу', Discover: 'Обзор',
  'Add to vault': 'Добавить в библиотеку', 'Already in vault': 'Уже в библиотеке',
  'Open item': 'Открыть запись', 'Preview title': 'Предпросмотр тайтла',
  'Try again in {value0}s': 'Повторить через {value0} с', 'Retry search': 'Повторить поиск', 'Switch to local-only': 'Переключиться на локальный каталог', 'Add title manually': 'Добавить тайтл вручную',
  'Local catalog searches names and aliases in every language.': 'Локальный каталог ищет названия и псевдонимы на всех языках.',
  'Local Catalog searches titles, authors and verified edition ISBNs.': 'Локальный каталог ищет названия, авторов и подтверждённые ISBN изданий.',
  'Local matches may be incomplete. Try Wikidata for broader discovery.': 'Локальные результаты могут быть неполными. Для более широкого поиска попробуйте Wikidata.',
  'Wikidata checks up to 8 title matches in the selected language. Only confirmed media types are shown; works and editions remain separate. Try an original title or another search language if results are incomplete.': 'Wikidata проверяет до 8 совпадений по названию на выбранном языке. Показаны только подтверждённые типы медиа; произведения и издания остаются отдельными. Если результатов мало, попробуйте оригинальное название или другой язык поиска.',
  'Book results include literary works. A work match does not confirm a particular edition.': 'Результаты книг включают литературные произведения. Совпадение произведения не подтверждает конкретное издание.',
  'No local matches. Search Wikidata or add a title manually.': 'Локальных совпадений нет. Выполните поиск в Wikidata или добавьте тайтл вручную.',
  'No matches. Try another title, change the Wikidata language, or add a title manually.': 'Совпадений нет. Попробуйте другое название, смените язык Wikidata или добавьте тайтл вручную.',
  'Search Wikidata': 'Искать в Wikidata', 'Original title: {value0}': 'Оригинальное название: {value0}', 'Also known as: {value0}': 'Также известно как: {value0}',
  'Structured source and work identity': 'Структурированный источник и идентичность произведения', Revision: 'Редакция',
  'Relationships are evidence only; editions, seasons and adaptations remain separate candidates.': 'Связи служат только подтверждением; издания, сезоны и адаптации остаются отдельными вариантами.',
  Trending: 'Популярное сейчас', Popular: 'Популярные', 'Top rated': 'С высоким рейтингом', Upcoming: 'Скоро выйдут',
  'Now playing': 'В кинотеатрах', 'On the air': 'В эфире', 'By genre': 'По жанру', 'Similar titles': 'Похожие тайтлы', Recommendations: 'Рекомендации', 'For you': 'Для вас',
  Action: 'Боевик', Adventure: 'Приключения', Animation: 'Анимация', Comedy: 'Комедия', Crime: 'Криминал', Drama: 'Драма', Fantasy: 'Фэнтези', Horror: 'Ужасы', Mystery: 'Детектив', Romance: 'Мелодрама', 'Science fiction': 'Научная фантастика', Thriller: 'Триллер',
  'Action & adventure': 'Боевик и приключения', Documentary: 'Документальный', Family: 'Семейный', Kids: 'Детский', Reality: 'Реалити', 'Sci-fi & fantasy': 'Фантастика и фэнтези', 'War & politics': 'Война и политика',
  'Provider details are unavailable. Your saved item has not changed.': 'Данные источника недоступны. Сохранённая запись не изменена.',
  'This item has no supported provider ID. You can browse ': 'У записи нет поддерживаемого ID. Откройте ',
  ' for catalog information; your personal tracking stays available here.': ' для информации в каталоге; личное отслеживание доступно здесь.',
  'Provider metadata, separate from your personal tracking.': 'Метаданные источника отдельно от вашего личного отслеживания.',
  'No linked titles were returned for this title.': 'Для этого тайтла не найдено связанных произведений.',
  'Connections from AniList, not a complete watch order. Search Discover to preview and add a title; nothing is added automatically.': 'Связи из AniList, это не полный порядок просмотра. Найдите тайтл в Каталоге, чтобы посмотреть и добавить его; автоматически ничего не добавляется.',
  'Related titles': 'Связанные произведения', 'Search in Discover': 'Найти в Каталоге',
  'Show fewer related titles': 'Скрыть связанные произведения', 'Up to 24 non-adult connections are shown. Open AniList for the full relation graph.': 'Показано до 24 связей без контента для взрослых. Полный список связей доступен в AniList.',
  'Local suggestions update as you type.': 'Локальные подсказки обновляются при вводе.',
  'Local suggestions update as you type. Press Search or Enter to search Wikidata.': 'Локальные подсказки обновляются при вводе. Нажмите «Искать» или Enter для поиска в Wikidata.',
  'Press Search or Enter to search this source.': 'Нажмите «Искать» или Enter для поиска в этом источнике.',
  'Local catalog only (all languages)': 'Только локальный каталог (все языки)',
  'Local catalog first, then Wikidata': 'Сначала локальный каталог, затем Wikidata',
  'Wikidata only': 'Только Wikidata',
  'MyAnimeList / Jikan': 'MyAnimeList / Jikan', Kitsu: 'Kitsu', Shikimori: 'Shikimori',
  'Search options & sources': 'Параметры поиска и источники',
  'Wikidata search language: {value0}': 'Язык поиска Wikidata: {value0}',
  'This source is unavailable by policy. Choose Local catalog or Wikidata, or add a title manually.': 'Этот источник недоступен по правилам. Выберите локальный каталог или Wikidata либо добавьте тайтл вручную.',
  'Search failed. Try again.': 'Не удалось выполнить поиск. Попробуйте ещё раз.',
  'Search in {value0}': 'Искать в {value0}',
  'No results yet': 'Пока нет результатов',
  Editions: 'Издания', 'Choose an edition': 'Выберите издание',
  'No verified editions are available in the Local Catalog.': 'В локальном каталоге нет подтверждённых изданий.',
  'Could not load more editions. Your selection is still available.': 'Не удалось загрузить другие издания. Ваш выбор сохранён.',
  'Loading editions…': 'Загружаем издания…', 'Browse all editions': 'Показать все издания', 'Show more editions': 'Показать ещё издания',
  'ISBN-13': 'ISBN-13', 'ISBN-10': 'ISBN-10', Publisher: 'Издательство', 'Publication date': 'Дата публикации', Language: 'Язык', Format: 'Формат', 'Page count': 'Количество страниц',
  'Work kind': 'Тип произведения', 'Not provided': 'Не указано', 'Alternative titles': 'Альтернативные названия', Authors: 'Авторы', 'Source identity': 'Идентификатор источника',
  'Choose an edition to continue': 'Выберите издание, чтобы продолжить', 'Add work without edition': 'Добавить произведение без издания',
  'TMDB metadata and provenance': 'Метаданные TMDB и источник', 'TMDB details': 'Данные TMDB', 'Original language': 'Язык оригинала', 'Not listed': 'Не указано', 'Release date': 'Дата выхода', Runtime: 'Длительность', 'TMDB votes': 'Голоса TMDB',
  'Movie and TV metadata supplied by TMDB.': 'Данные о фильмах и сериалах предоставлены TMDB.', 'TMDB API attribution details': 'Информация об атрибуции TMDB API',
  'Explore similar titles': 'Похожие тайтлы', 'Get recommendations': 'Рекомендации', Episodes: 'Эпизоды', 'Collection titles': 'Фильмы коллекции',
  'Movies & TV': 'Фильмы и сериалы', 'Anime & manga': 'Аниме и манга', Books: 'Книги',
  'For you (personalized)': 'Для вас (персонально)', Year: 'Год', '(title search and genre feed)': '(поиск по названию и жанрам)', 'Release year': 'Год выхода', 'Any year': 'Любой год',
  'Search title': 'Название для поиска', 'Search movies and TV': 'Поиск фильмов и сериалов',
  'Source material': 'Первоисточник',
  'Local catalog searches as you type. TMDB and Wikidata searches start when you press Search.': 'Локальный каталог ищет при вводе. Поиск в TMDB и Wikidata начинается после нажатия «Искать».',
  'Catalog source': 'Источник каталога', 'Unified search (Local + Wikidata + TMDB)': 'Общий поиск (локальный каталог + Wikidata + TMDB)',
  'Local catalog only': 'Только локальный каталог', Wikidata: 'Wikidata', TMDB: 'TMDB', Genre: 'Жанр', 'Choose a genre': 'Выберите жанр', Retry: 'Повторить',
  'Open saved title': 'Открыть сохранённый тайтл', 'Loading…': 'Загрузка…', 'Show more': 'Показать ещё',
}

export function useV13Copy(baseCopy: (key: MessageKey, vars?: Record<string, string | number>) => string = defaultBaseCopy) {
  const { locale } = useLocale()
  return (textOrKey: string, vars?: Record<string, string | number>) => {
    let text = textOrKey
    try { text = baseCopy(textOrKey as MessageKey, vars) } catch { /* Literal component copy. */ }
    if (locale !== 'ru') return text.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? vars?.[`value${key}`] ?? `{${key}}`))
    const preview = /^Preview (.+)$/.exec(text)
    const translated = russianCopy[text] ?? (preview ? `Предпросмотр: ${preview[1]}` : translateMessage(locale, text))
    return translated.replace(/\{(\w+)\}/g, (_, key: string) => String(vars?.[key] ?? vars?.[`value${key}`] ?? `{${key}}`))
  }
}
