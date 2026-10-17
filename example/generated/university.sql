CREATE TABLE University (name varchar(255) NOT NULL, PRIMARY KEY(name));
CREATE TABLE Course (name varchar(255), faculty varchar(255) NOT NULL, PRIMARY KEY(faculty), FOREIGN KEY(University_name) REFERENCES University(University_name));
CREATE TABLE Student (matNo int NOT NULL, name varchar(255), address_street varchar(255), address_zip int, address_city varchar(255), PRIMARY KEY(matNo));
CREATE TABLE Enrolment (since varchar(255), FOREIGN KEY(Student_matNo) REFERENCES Student(Student_matNo), FOREIGN KEY(University_name) REFERENCES University(University_name), PRIMARY KEY(Student_matNo, University_name));
