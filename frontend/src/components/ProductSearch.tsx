import { useState } from 'react'

type Props = {
  onSearch: (value: string) => void
}

function ProductSearch({ onSearch }: Props) {
  const [input, setInput] = useState('')

  return (
    <form
      className="product-search"
      role="search"
      aria-label="Ürün arama"
      onSubmit={(event) => {
        event.preventDefault()
        const query = input.trim()
        setInput(query)
        onSearch(query)
      }}
    >
      <label htmlFor="product-search-input">Ürün ara</label>

      <div className="search-controls">
        <input
          id="product-search-input"
          name="q"
          type="search"
          placeholder="Süt, yoğurt..."
          maxLength={100}
          value={input}
          onChange={(event) => {
            const value = event.target.value
            setInput(value)

            if (value === '') {
              onSearch('')
            }
          }}
        />

        <button type="submit" className="detail-button">
          Ara
        </button>

        <button
          type="button"
          className="search-clear"
          onClick={() => {
            setInput('')
            onSearch('')
          }}
        >
          Temizle
        </button>
      </div>
    </form>
  )
}

export default ProductSearch