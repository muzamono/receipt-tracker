import Categories from './Categories'
import PaymentTypes from './PaymentTypes'

export default function Settings() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <Categories />
      <PaymentTypes />
    </div>
  )
}
