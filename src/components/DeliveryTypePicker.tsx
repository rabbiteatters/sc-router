import { useEffect, useState } from 'react'
import { DELIVERY_TYPES, parseDeliveryType } from '../lib/haulTypes'
import type { DeliveryType } from '../types'
import { SuggestPopup } from './SuggestPopup'

interface Props {
  value: DeliveryType
  onChange: (deliveryType: DeliveryType) => void
  idPrefix?: string
}

export function DeliveryTypePicker({
  value,
  onChange,
  idPrefix = 'delivery-type',
}: Props) {
  const [text, setText] = useState<string>(value)

  useEffect(() => {
    setText(value)
  }, [value])

  return (
    <SuggestPopup
      label="Delivery type"
      options={[...DELIVERY_TYPES]}
      value={text}
      idPrefix={idPrefix}
      onChange={(next) => {
        setText(next)
        if ((DELIVERY_TYPES as string[]).includes(next)) {
          onChange(next as DeliveryType)
          return
        }
        const parsed = parseDeliveryType(next)
        if (parsed) onChange(parsed)
      }}
    />
  )
}
