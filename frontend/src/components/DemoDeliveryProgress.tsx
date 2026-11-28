import { demoDeliveryLabel } from '../orders.ts'
import type { DemoDelivery } from '../orders.ts'
import './CheckoutPanel.css'

const dateFormat = new Intl.DateTimeFormat('tr-TR', {
  dateStyle: 'short',
  timeStyle: 'short',
})

export default function DemoDeliveryProgress({
  delivery,
}: {
  delivery: DemoDelivery
}) {
  const stages = [
    { status: 'PREPARING', at: delivery.startedAt },
    { status: 'OUT_FOR_DELIVERY', at: delivery.outForDeliveryAt },
    { status: 'DELIVERED', at: delivery.deliveredAt },
  ] as const
  const current = stages.findIndex((stage) => stage.status === delivery.status)

  return (
    <div className="demo-delivery-progress">
      <strong>Demo teslimat · {demoDeliveryLabel(delivery.status)}</strong>
      <ol>
        {stages.map(({ status, at }, index) => (
          <li
            key={status}
            aria-current={index === current ? 'step' : undefined}
          >
            {demoDeliveryLabel(status)} · {index > current ? 'Planlanan ' : ''}
            <time dateTime={at}>{dateFormat.format(new Date(at))}</time>
          </li>
        ))}
      </ol>
    </div>
  )
}
