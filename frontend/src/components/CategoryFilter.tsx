import { useEffect, useState } from 'react'

type Category = {
  id: number
  name: string
  slug: string
}

type Props = {
  selectedCategoryId: number | null
  onSelect: (categoryId: number | null) => void
}

type CategoryState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'success'; categories: Category[] }

function CategoryFilter({ selectedCategoryId, onSelect }: Props) {
  const [state, setState] = useState<CategoryState>({ status: 'loading' })
  const [retryCount, setRetryCount] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    async function loadCategories() {
      setState({ status: 'loading' })

      try {
        const response = await fetch('/api/categories', {
          signal: controller.signal,
        })

        if (!response.ok) {
          throw new Error('Kategori isteği başarısız.')
        }

        const categories: Category[] = await response.json()

        if (!controller.signal.aborted) {
          setState({ status: 'success', categories })
        }
      } catch {
        if (!controller.signal.aborted) {
          setState({ status: 'error' })
        }
      }
    }

    void loadCategories()

    return () => controller.abort()
  }, [retryCount])

  return (
    <section className="category-filter" aria-label="Kategori filtresi">
      <div className="category-buttons" role="group" aria-label="Kategori seçimi">
        <button
          type="button"
          aria-pressed={selectedCategoryId === null}
          onClick={() => onSelect(null)}
        >
          Tümü
        </button>

        {state.status === 'success' && state.categories.map((category) => (
          <button
            type="button"
            key={category.id}
            aria-pressed={selectedCategoryId === category.id}
            onClick={() => onSelect(category.id)}
          >
            {category.name}
          </button>
        ))}
      </div>

      {state.status === 'loading' && (
        <p role="status">Kategoriler yükleniyor…</p>
      )}

      {state.status === 'error' && (
        <div className="message" role="alert">
          <p>Kategoriler yüklenemedi.</p>
          <button
            type="button"
            onClick={() => setRetryCount((count) => count + 1)}
          >
            Kategorileri tekrar yükle
          </button>
        </div>
      )}
    </section>
  )
}

export default CategoryFilter