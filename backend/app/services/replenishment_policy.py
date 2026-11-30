TRANSITIONS = {"pendiente": {"pospuesto", "descartado"}, "pospuesto": {"pendiente", "descartado"}, "descartado": set(), "recibido": set()}

def can_transition(current, target):
    return target in TRANSITIONS.get(current, set())

def receipt_allowed(status, received, planned, quantity):
    return status == "pendiente" and received == 0 and planned > 0 and quantity == planned
