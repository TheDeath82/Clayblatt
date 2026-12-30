"""Gemeinsame Fehlerklasse für die API."""


class ApiError(Exception):
    """Fehler mit HTTP-Status und lesbarer deutscher Meldung."""

    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message
