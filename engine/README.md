# FXD-Tables formula engine

This module implements formula cell evaluation for the **FXD-Tables** conformance profile.
`FXD-Core` readers only need to handle literal `{ value }` cells; formula evaluation is
optional and gated by document profile in the reference writer.
