import Categories from './Categories'
import PaymentTypes from './PaymentTypes'
import Preferences from './Preferences'

export default function Settings() {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
      <Preferences />
      <Categories />
      <PaymentTypes />
    </div>
  )
}
