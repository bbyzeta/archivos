package csg.gob.mx.convocatoria.service;

/** Nivel de acceso de un usuario a una carpeta; cada nivel incluye los anteriores. */
public enum AccessLevel {
    VIEW, EDIT, OWNER;

    public boolean allows(AccessLevel needed) {
        return compareTo(needed) >= 0;
    }
}
