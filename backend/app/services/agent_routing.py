import unicodedata

def select_agent(message: str, requested: str) -> str:
    if requested != "automatico":
        return requested

    text = unicodedata.normalize("NFD", message.lower())
    text = "".join(
        char for char in text
        if unicodedata.category(char) != "Mn"
    )

    inventory_keywords = (
        "inventario",
        "stock",
        "demanda",
        "prediccion",
        "predecir",
        "pronostico",
        "reabastecer",
        "recomendacion",
        "priorizar",
        "sobrestock",
        "faltantes",
        "excedentes",
        "cobertura",
        "deficit",
        "baja rotacion",
        "necesitan reposicion",
        "requieren reposicion",
        "reponer",
        "reabastecimiento",
        "pronosticar",
    )

    tracking_keywords = (
        "seguimiento",
        "pendiente",
        "pospuesto",
        "posponer",
        "aplazar",
        "reactivar",
        "descartar",
        "descartado",
        "recibi",
        "recibido",
        "recibieron",
        "recepcion",
        "entrega",
        "reposicion realizada",
        "reposicion completada",
        "reposicion registrada",
        "reposiciones registradas",
        "reposiciones pendientes",
        "reabastecimientos registrados",
        "unidades planificadas",
        "unidades recibidas",
        "reposiciones pospuestas",
    )

    action_keywords = (
        "posponer",
        "aplazar",
        "reactivar",
        "descartar",
        "confirmar recepcion",
        "marcar como recibido",
    )

    requires_inventory = any(
        word in text for word in inventory_keywords
    )

    requires_tracking = any(
        word in text for word in tracking_keywords
    )

    requires_action = any(
        word in text for word in action_keywords
    )

    if requires_action and not requires_inventory:
        return "seguimiento"

    if requires_inventory and requires_tracking:
        return "colaboracion"

    if requires_tracking:
        return "seguimiento"

    return "inventario"
