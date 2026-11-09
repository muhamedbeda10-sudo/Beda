import { describe, expect, it } from 'vitest'
import { productNameDimensions } from './qualityRecords'

describe('a product name’s dimensions', () => {
  it('are the parts after the product, each once, in order', () => {
    expect(productNameDimensions('SM Gondola Head Upright Tube : 2250 : 30X30 : X S')).toEqual(['2250', '30X30', 'X S'])
    expect(productNameDimensions('Beam : 2700 :  : 2700')).toEqual(['2700'])
  })
  it('are none for a name without them', () => {
    expect(productNameDimensions('Upright frame')).toEqual([])
    expect(productNameDimensions('')).toEqual([])
  })
})
