<!-- SPDX-License-Identifier: LicenseRef-PolyForm-Internal-Use-1.0.0 -->
<!-- Copyright (C) 2006-2026 DIY Accounting Limited -->
This article explains how Capital Allowances are calculated within the accounts.

The tax written down value is the price paid less the capital allowances whereas the written down book value is the price paid less depreciation. 
You can use any depreciation rate you like for an asset but the HMRC prescribes specific capital allowance percentages.
Try this example (entering it into the Year End 2012 accounts):
A machine was bought in 10th April 2010 for £1000 and has depreciated by £100 before the April 2011. It continues to depreciate at 10% per year. The written down value on 6th April 2011 is £900 (matching the depreciation)
Enter:
    1. B14: 10/04/2010
    2. C14: A Machine
    3. E14: 1000
    4. F14: 100
    5. O14: 900
A written down value of £720 is calculated for the end of 2012,
Columns W through Z remain blank.
The machine is sold on the 1st August 2011 for £500.
Enter:
    6. U14: 01/08/2011
    7. V14: 500  
As soon as the 500 is entered columns W through Z, including Y are calculated.
Selling below the written down value is a loss, £220 in this case. The £220 is a balancing allowance. It is due when the machine has a pool of its own, because it is also used privately, and is then reduced for the private use ([HMRC manual CA27005](https://www.gov.uk/hmrc-internal-manuals/capital-allowances-manual/ca27005)), or when the trade ends ([HMRC manual CA23210](https://www.gov.uk/hmrc-internal-manuals/capital-allowances-manual/ca23210)). In the main pool or the special rate pool, while the trade goes on, the £500 comes off the pool and the rest of the pool goes on with writing down allowances.

A car claims writing down allowance and never the annual investment allowance. See [where a car goes in the fixed assets workbook](where-does-a-car-go-in-the-fixed-assets-workbook.html) for the rows to use.
